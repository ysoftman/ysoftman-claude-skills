import type { AgentStatus, On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import { nextFire } from "../hooks/cron";
import { bar, cells, rtkCommands, tokensOf, wrap } from "../hooks/format";
import { HISTORY_ROWS } from "../hooks/history";
import { remoteRepo } from "../hooks/pr";
import { rainSpeed } from "../hooks/rain";
import { C } from "../hooks/theme";

const HINT = {
	component: "PromptHint",
	requestId: "prompt-hint",
	props: { isDraft: false, isWorking: false, hint: "? for shortcuts" },
} as const;

const PANE = {
	component: "Pane",
	requestId: "summary",
	props: {
		title: "summary",
		isFocused: false,
		bodyColumns: 100,
		placement: "dock",
		scroll: { offset: 0, bodyRows: 40 },
		view: {},
	},
} as const;

const SPIN = "[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]";

const spawn = (description: string, subagentType: string, extra: object = {}) =>
	({
		tool_use_id: `tu-${description}`,
		prompt: "do it",
		description,
		subagentType,
		provider: { plugin: "engine", tier: "core" },
		parentModel: "claude-opus-5-5",
		background: true,
		fork: false,
		...extra,
	}) as const;

const bindChord = (on: On) => {
	on("env.get", () => ({ value: "/home/me" }));
	on("fs.read", (_, e) => ({
		value:
			e.path === "/home/me/.claude/keybindings.json"
				? JSON.stringify({
						bindings: [
							{
								context: "Chat",
								bindings: {
									"ctrl+x s": "command:summary",
									"ctrl+x h": "command:panes",
								},
							},
							{
								context: "Global",
								bindings: { "ctrl+<": "pane:previous", "ctrl+>": "pane:next" },
							},
						],
					})
				: "",
	}));
};

type Gh = {
	remote: string;
	reply: string;
	exitCode: number;
	calls: string[][];
};

const RTK_GAIN =
	'{"summary":{"total_commands":12123,"total_input":3416079,"total_output":2571011,"total_saved":849132,"avg_savings_pct":24.85,"total_time_ms":1741341,"avg_time_ms":176,"oversized_excluded":31}}';

const RTK_PROJECT =
	'{"summary":{"total_commands":429,"total_input":136468,"total_output":103675,"total_saved":32793,"avg_savings_pct":24.03,"total_time_ms":118498,"avg_time_ms":276,"oversized_excluded":0}}';

// what `rtk gain --text` prints
const RTK_TEXT = `RTK Token Savings (Global Scope)
════════════════════════════════════════

Total commands:    12123
Tokens saved:      849.1K (24.9%)
Efficiency meter: ██████░░░░░░░░░░░░░░░░░░ 24.9%

By Command
────────────────────────────────────────────────────────────────────────
  #  Command                   Count   Saved  Total%    Time  Impact    
────────────────────────────────────────────────────────────────────────
 1.  rtk read                  11031  600.0K   91.4%     0ms  ██████████
 2.  rtk git show v1.0.0:s...      1  150.0K  100.0%    27ms  ███░░░░░░░
 3.  rtk grep                    980   75.5K   30.1%   14.3s  █░░░░░░░░░
 4.  rtk go test ./...             3    9.0K   97.7%    1m5s  ░░░░░░░░░░
 5.  rtk:toml make build           2     812   12.0%   551ms  ░░░░░░░░░░
────────────────────────────────────────────────────────────────────────
`;

const setup = async (
	$: Engine,
	on: On,
	start: {
		status?: string;
		gh?: Partial<Gh>;
		ps?: string;
		rtk?: string;
		rtkText?: string;
		// the plugin holding /panes
		holder?: string;
	} = {},
) => {
	const clock = mock.clock(on, { now: 1_000_000 });
	const live: Record<string, AgentStatus> = {};
	let n = 0;
	on("session.start", (_, e) => ({ cwd: e.cwd }));
	on("command.register", (_, e) => ({ value: { command: e.name } }));
	on("agent.spawn", (_, e) => {
		const id = `a${++n}`;
		if (e.workflow === undefined) {
			live[id] = "running";
		}
		return {
			model:
				e.subagentType === "reviewer"
					? "claude-sonnet-5-5"
					: "claude-haiku-5-5",
			agentId: id,
		};
	});
	// only what the mod reads of an agent, so not the whole record the kit types
	on("agent.list", () => ({
		value: Object.entries(live).map(([id, status]) => ({
			id,
			status,
			description: "",
			type: "fork",
		})) as never,
	}));
	const fail: Record<
		string,
		{ deny: string } | { isError: true; result: null; text: string }
	> = {};
	const results: Record<string, { result: unknown; isReadOnly?: true }> = {};
	on("tool.call", (_, e) => {
		const tool = String(e.tool);
		return fail[tool] ?? results[tool] ?? { result: "ok" };
	});
	const git = { status: start.status ?? "", log: "" };
	const gh: Gh = { remote: "", reply: "", exitCode: 0, calls: [], ...start.gh };
	// rtk is not installed unless a test gives its reply; -p answers `project`,
	// --text `text`, a flag it does not know unless a test gives that
	const rtk = {
		reply: start.rtk,
		project: RTK_PROJECT,
		text: start.rtkText,
		calls: [] as string[][],
		cwds: [] as (string | undefined)[],
	};
	on("process.run", (_, e) => {
		if (e.argv[0] === "rtk") {
			rtk.calls.push([...e.argv]);
			rtk.cwds.push(e.init?.cwd);
			// no shell runs it, so a missing executable rejects the call
			if (rtk.reply === undefined) {
				return { deny: "spawn rtk ENOENT" };
			}
			const isText = e.argv.includes("--text");
			return {
				value: {
					exitCode: isText && rtk.text === undefined ? 2 : 0,
					stdout: isText
						? (rtk.text ?? "")
						: e.argv.includes("-p")
							? rtk.project
							: rtk.reply,
					stderr: "",
					isStdoutTruncated: false,
					isStderrTruncated: false,
				},
			};
		}
		const isGh = e.argv[0] === "gh";
		if (isGh) {
			gh.calls.push([...e.argv]);
		}
		return {
			value: {
				exitCode: isGh ? gh.exitCode : 0,
				stdout: isGh
					? gh.reply
					: e.argv[0] === "sh"
						? (start.ps ?? "claude\n")
						: e.argv.includes("rev-parse")
							? "/repo\n"
							: e.argv.includes("log")
								? git.log
								: e.argv.includes("--get-regexp")
									? gh.remote
									: git.status,
				stderr: "",
				isStdoutTruncated: false,
				isStderrTruncated: false,
			},
		};
	});
	on("turn.complete", (_, e) => ({ text: e.answer }));
	on("prompt.submit", (_, e) => ({ text: e.text }));
	// biome-ignore lint/correctness/useYield: a streaming hook must be a generator; this one streams nothing
	on("turn.step", async function* (_, e) {
		return {
			turnId: e.turnId,
			index: e.index,
			answer: "",
			toolUses: [],
			stopReason: "end_turn",
			usage: null,
		};
	});
	on("command.list", () => ({
		value: [
			...["jira", "commit"].map((name) => ({
				name,
				description: "",
				source: "user" as const,
			})),
			{
				name: "panes",
				description: "",
				source: "plugin" as const,
				plugin: start.holder ?? "summary",
			},
		],
	}));
	const ai: { text?: string; prompt?: string } = { text: "summary pane 커밋" };
	const usage = {
		input_tokens: 0,
		output_tokens: 0,
		cache_creation_input_tokens: 0,
		cache_read_input_tokens: 0,
	};
	on("model.complete", (_, e) => {
		ai.prompt = e.prompt;
		return {
			value:
				ai.text === undefined
					? { isAnswered: false, reason: "empty-reply", usage }
					: { isAnswered: true, text: ai.text, usage },
		};
	});
	const panes: string[] = [];
	const opened: string[] = [];
	const hidden = new Set<string>();
	on("ui.open", (_, e) => {
		hidden.delete(e.id);
		panes.push(e.id);
		opened.push(e.id);
		return { value: { isPlaced: true } };
	});
	on("ui.close", (_, e) => {
		panes.splice(panes.indexOf(e.id), 1);
		return { value: undefined };
	});
	on("ui.panes", () => ({
		value: panes.map((id) => ({
			id,
			title: id,
			isShown: !hidden.has(id),
			isFocused: false,
			isPlaced: true,
		})),
	}));
	on("ui.render", { component: "PromptHint" }, ($$, e) => {
		const { Text } = $$.ui.resolve(e);
		return <Text>{e.props.tail ?? ""}</Text>;
	});
	const writes: string[] = [];
	const state: Record<string, unknown> = {};
	on("state.set", (_, e, next) => {
		writes.push(e.key);
		state[e.key] = e.value;
		return next(e);
	});
	// the engine beneath the wheel: the pane window moves to e.offset
	const moves: number[] = [];
	on("ui.scroll", (_, e) => {
		moves.push(e.offset);
		return {};
	});
	// not interactive, so the tests start with the pane closed
	await $.session.start({ cwd: "/", surface: null, isInteractive: false });

	const shows = async (text: RegExp) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			...PANE,
		});
		const found = await ui.find({ text });
		await ui.unmount();
		return found !== undefined;
	};
	const header = async () => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			...PANE,
		});
		const title = await ui.find({ type: "Text", text: /^SUMMARY$/ });
		await ui.unmount();
		return title?.props.color;
	};
	return {
		ai,
		clock,
		fail,
		gh,
		git,
		header,
		hidden,
		live,
		moves,
		opened,
		panes,
		results,
		rtk,
		shows,
		writes,
		// the commands list's first shown command
		historyAt: () => (state.historyAt ?? 0) as number,
	};
};

test("the header counts the agents running and the background shells", async ($, on) => {
	const { clock, live, results } = await setup($, on);
	await $.agent.spawn(spawn("PR 리뷰", "reviewer"));
	await $.agent.spawn(spawn("오타 검사", "typo-checker", { name: "typo" }));
	// the engine's own call site carries agentId; the kit's $.tool.call types leave it out
	await $.tool.call({ tool: "Read", file_path: "/x", agentId: "a1" } as never);
	await clock.advance(42_000);
	live.a2 = "completed";
	await clock.advance(23_000);
	results.Bash = {
		result: {
			stdout: "",
			stderr: "",
			interrupted: false,
			backgroundTaskId: "b1",
		},
	};
	await $.tool.call({
		tool: "Bash",
		command: "bun test --watch",
		run_in_background: true,
	} as never);

	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		expect(await ui.find({ text: /^🤖 1 agent$/ })).toBeDefined();
		// the shell has its row in commands, above the list
		expect(
			await ui.find({ text: new RegExp(`^ {2}${SPIN} 1 bg 0s$`) }),
		).toBeDefined();
		expect(
			await ui.find({
				type: "Text",
				text: new RegExp(`^${SPIN} bun test --watch {2}bg 0s$`),
			}),
		).toBeDefined();
		// the agent at work has its card; the one that ended 23 s ago has none
		// left, and the shell never had one
		expect(await ui.findAll({ type: "Text", text: /^reviewer$/ })).toHaveLength(
			1,
		);
		expect(await ui.find({ type: "Text", text: /^typo$/ })).toBeUndefined();
		expect(await ui.find({ type: "Text", text: /^● shell/ })).toBeUndefined();
		await ui.unmount();
	}
});

test("a workflow agent the engine never lists runs until its turn completes", async ($, on) => {
	const { clock, shows } = await setup($, on);
	await $.agent.spawn(
		spawn("워크플로", "general-purpose", {
			workflow: { runId: "wf_1", agentIndex: 1 },
		}),
	);
	await clock.advance(5_000);
	expect(await shows(/^🤖 1 agent$/)).toBe(true);

	await $.turn.complete({
		answer: "ok",
		durationMs: 5_000,
		isAborted: false,
		turnId: "t1",
		agentId: "a1",
		reason: "answer",
	});
	await clock.advance(3_000);
	expect(await shows(/🤖/)).toBe(false);
});

test("idle teammates, untracked and repeated tool calls write no state", async ($, on) => {
	const { clock, live, shows, writes } = await setup($, on);
	await $.agent.spawn(spawn("취약점 검사", "vulnerability-package-checker"));
	await clock.advance(2_000);
	expect(await shows(/^🤖 1 agent$/)).toBe(true);
	live.a1 = "idle";
	await clock.advance(1_000);
	expect(await shows(/🤖/)).toBe(false);

	const before = writes.length;
	await clock.advance(5_000);
	await $.tool.call({ tool: "Read", file_path: "/x", agentId: "zz" } as never);
	expect(writes.length).toBe(before);

	live.a1 = "running";
	await $.tool.call({ tool: "Read", file_path: "/x", agentId: "a1" } as never);
	const afterFirst = writes.length;
	await $.tool.call({ tool: "Read", file_path: "/y", agentId: "a1" } as never);
	expect(writes.length).toBe(afterFirst);
});

test("the hint line carries the toggle only while the pane is closed", async ($, on) => {
	bindChord(on);
	const { panes } = await setup($, on);
	await $.agent.spawn(spawn("PR 리뷰", "reviewer"));
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...HINT,
	});
	expect(await ui.find({ text: /^ctrl\+x s summary$/ })).toBeDefined();
	expect(await ui.find({ key: "toggle" })).toBeUndefined();

	await $.command.run({ command: "summary", args: "" } as never);
	expect(panes).toEqual(["summary"]);
	expect(await ui.find({ text: /summary/ })).toBeUndefined();

	await $.command.run({ command: "summary", args: "" } as never);
	expect(panes).toEqual([]);
	expect(await ui.find({ text: /^ctrl\+x s summary$/ })).toBeDefined();
	await ui.unmount();
});

test("a pane hidden behind another tab is brought back instead of closed", async ($, on) => {
	bindChord(on);
	const { clock, hidden, panes } = await setup($, on);
	const run = () => $.command.run({ command: "summary", args: "" } as never);
	await run();
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...HINT,
	});
	const hint = /^ctrl\+x s summary$/;
	expect(await ui.find({ text: hint })).toBeUndefined();

	hidden.add("summary");
	await clock.advance(100);
	expect(await ui.find({ text: hint })).toBeDefined();

	expect((await run()).text).toBeUndefined();
	expect(panes).toEqual(["summary"]);
	expect(hidden.size).toBe(0);
	expect(await ui.find({ text: hint })).toBeUndefined();
	await ui.unmount();
});

test("a tail a hook above set stays ahead of the toggle hint", async ($, on) => {
	bindChord(on);
	await setup($, on);
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...HINT,
		props: { ...HINT.props, tail: "deploy 3/9" },
	});
	expect(
		await ui.find({ text: /^deploy 3\/9 · ctrl\+x s summary$/ }),
	).toBeDefined();
	await ui.unmount();
});

test("a forked skill the engine runs with no agent.spawn counts once it steps", async ($, on) => {
	const { clock, live, shows } = await setup($, on);
	live.f1 = "running";
	for await (const _ of $.turn.step({
		turnId: "t1",
		index: 0,
		model: "claude-opus-5-5",
		messageCount: 1,
		agentId: "f1",
	})) {
	}
	expect(await shows(/^🤖 1 agent$/)).toBe(true);

	live.f1 = "completed";
	await clock.advance(2_000);
	expect(await shows(/🤖/)).toBe(false);
});

test("the pane lists skill runs with the model each ran on", async ($, on) => {
	const { shows } = await setup($, on);
	const type = (text: string) =>
		$.prompt.submit({ text, wait: false, origin: { kind: "composer" } });
	const step = async (turnId: string) => {
		for await (const _ of $.turn.step({
			turnId,
			index: 0,
			model: "claude-sonnet-5-5",
			effort: "low",
			messageCount: 1,
		})) {
		}
	};
	await type("/jira list");
	await step("t1");
	await $.turn.complete(finish("t1", ""));
	await type("/commit");
	await step("t2");
	expect(await shows(new RegExp(`^${SPIN} commit sonnet-5-5 · low 0s$`))).toBe(
		true,
	);
	expect(await shows(/^🔧 commit 0s$/)).toBe(true);
	expect(await shows(/^✓ jira sonnet-5-5 · low 0s$/)).toBe(true);
	expect(await shows(/^sonnet-5-5 · low$/)).toBe(true);
});

test("a skill a subagent loads shows under its label", async ($, on) => {
	const { shows } = await setup($, on);
	const ran = await $.agent.spawn(spawn("페이지 개선", "general-purpose"));
	await $.tool.call({
		tool: "Skill",
		skill: "dataviz",
		agentId: ran.agentId,
	} as never);
	expect(await shows(new RegExp(`^${SPIN} dataviz @general-purpose `))).toBe(
		true,
	);
	expect(await shows(/^🔧 dataviz @general-purpose 0s$/)).toBe(true);
});

test("the shimmer sweeps a full cycle without breaking the pane", async ($, on) => {
	const { clock, shows } = await setup($, on);
	await $.agent.spawn(spawn("PR 리뷰", "reviewer"));
	for (let i = 0; i < 110; i++) {
		await clock.advance(100);
		expect(await shows(/^━+$/)).toBe(true);
	}
});

const rainWords = (cells: string) => {
	const bytes = (
		Uint8Array as unknown as { fromBase64(s: string): Uint8Array }
	).fromBase64(cells);
	return [...new Uint32Array(bytes.buffer)];
};

test("matrix rain falls on the bottom edge of the pane, over the shortcuts, only while work runs", async ($, on) => {
	const blits: string[] = [];
	on("ui.blit", (_, e) => {
		if ("cells" in e && e.requestId === "summary" && e.key === "rain") {
			blits.push(e.cells);
		}
		return { value: {} };
	});
	const { clock, hidden } = await setup($, on);
	await $.command.run({ command: "summary", args: "" } as never);
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
	});
	type Node = {
		type: string;
		props: Record<string, unknown>;
		children: Node[];
	};
	const root = (await ui.drawn()) as unknown as Node;
	// docked: the pane takes its full height, and a spacer between the agents,
	// right under model time, and the rain pushes that one down
	expect(root.props.minHeight).toBe(PANE.props.scroll.bodyRows);
	expect(root.children.at(-3)?.props.flexGrow).toBe(1);
	const textOf = (n: Node | string): string =>
		typeof n === "string" ? n : (n.children ?? []).map(textOf).join("");
	expect(textOf(root.children.at(-5) ?? "")).toMatch(/^model time/);
	expect(textOf(root.children.at(-4) ?? "")).toMatch(/^agents/);
	const raster = root.children.at(-2);
	expect(raster?.type).toBe("Raster");
	expect(raster?.props).toMatchObject({ key: "rain", columns: 100, rows: 6 });
	const glyphs = (cells: string) =>
		rainWords(cells).filter((_, i) => i % 3 === 0);
	const words = rainWords(String(raster?.props.cells));
	expect(words).toHaveLength(100 * 6 * 3);
	const working = async (isWorking: boolean) => {
		const hint = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			...HINT,
			props: { ...HINT.props, isWorking },
		});
		await hint.unmount();
		await clock.advance(100);
	};

	const row = (cells: string, r: number) =>
		String.fromCodePoint(...glyphs(cells)).slice(r * 100, (r + 1) * 100);
	const MESSAGE = "wake up, neo... the matrix resumes when claude works";
	const still = (a: string, b: string) =>
		[0, 1, 2, 4, 5].every((r) => row(a, r) === row(b, r));

	// idle from the start: the still rain carries the message, typed in full,
	// and only its cursor blinks
	expect(row(String(raster?.props.cells), 3)).toContain(MESSAGE);
	await clock.advance(1_000);
	expect(blits.length).toBeLessThanOrEqual(3);

	// a turn running: rain at ~30 fps
	await working(true);
	const start = blits.length;
	await clock.advance(300);
	expect(blits.length - start).toBeGreaterThanOrEqual(8);
	expect(new Set(blits).size).toBeGreaterThan(1);
	const drops = glyphs(blits.at(-1) ?? "");
	expect(
		drops.every(
			(g) =>
				g === 0x20 || (g >= 0xff66 && g <= 0xff9d) || (g >= 0x30 && g <= 0x39),
		),
	).toBe(true);
	expect(drops.some((g) => g !== 0x20)).toBe(true);
	expect(row(blits.at(-1) ?? "", 3)).not.toContain("matrix");

	// the turn ends: the rain stops where it stood and the message types out
	const before = blits.length;
	await working(false);
	await clock.advance(400);
	// working frames never hold the cursor block, so the first that does is idle
	const firstIdle = blits.findIndex(
		(b, i) => i >= before && row(b, 3).includes("█"),
	);
	const last = blits[firstIdle - 1] ?? "";
	expect(row(blits.at(-1) ?? "", 3)).toContain("wake up");
	expect(row(blits.at(-1) ?? "", 3)).not.toContain("claude works");
	await clock.advance(2_500);
	const idle = blits.at(-1) ?? "";
	expect(row(idle, 3)).toContain(MESSAGE);
	expect(still(idle, last)).toBe(true);
	// typed out, only the cursor blinks
	const typed = blits.length;
	await clock.advance(1_000);
	expect(blits.length - typed).toBeLessThanOrEqual(3);
	// idle, the pane still redraws every 10 s: the same still rain
	await clock.advance(10_000);
	expect(
		still(String((await ui.find({ key: "rain" }))?.props.cells), last),
	).toBe(true);
	await working(true);

	hidden.add("summary");
	await clock.advance(100);
	const shown = blits.length;
	await clock.advance(300);
	expect(blits).toHaveLength(shown);
	await ui.unmount();

	// inline, the frame fits the tree, so the pane does not stretch
	const inline = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
		props: { ...PANE.props, placement: "inline" },
	});
	expect(
		((await inline.drawn()) as unknown as Node).props.minHeight,
	).toBeUndefined();
	await inline.unmount();
});

test("the rain falls faster for bigger models, more agents and more tokens", () => {
	expect(rainSpeed([], 0, 0)).toBe(0);
	expect(rainSpeed(["haiku-5-5"], 0, 0)).toBeLessThan(
		rainSpeed(["sonnet-5-5"], 0, 0),
	);
	expect(rainSpeed(["sonnet-5-5"], 0, 0)).toBeLessThan(
		rainSpeed(["opus-5-5 · high"], 0, 0),
	);
	// the biggest model running sets the pace
	expect(rainSpeed(["haiku-5-5", "opus-5-5"], 1, 0)).toBe(
		rainSpeed(["opus-5-5"], 1, 0),
	);
	expect(rainSpeed(["sonnet-5-5"], 3, 0)).toBeGreaterThan(
		rainSpeed(["sonnet-5-5"], 1, 0),
	);
	expect(rainSpeed(["sonnet-5-5"], 0, 200_000)).toBeGreaterThan(
		rainSpeed(["sonnet-5-5"], 0, 20_000),
	);
	expect(rainSpeed(["opus-5-5"], 20, 5_000_000)).toBe(3);
});

test("nextFire finds a cron's next minute in local time", () => {
	const at = (month: number, day: number, hour: number, minute: number) =>
		new Date(2026, month - 1, day, hour, minute).getTime();
	// Saturday 2026-10-10 15:32:15
	const now = at(10, 10, 15, 32) + 15_000;
	expect(nextFire("*/10 * * * *", now)).toBe(at(10, 10, 15, 40));
	expect(nextFire("37 15 10 10 *", now)).toBe(at(10, 10, 15, 37));
	expect(nextFire("0 9 * * 1-5", now)).toBe(at(10, 12, 9, 0));
	expect(nextFire("0 0 * * 0,6", now)).toBe(at(10, 11, 0, 0));
	expect(nextFire("0 12 15 * 7", now)).toBe(at(10, 11, 12, 0));
	expect(nextFire("30 15 10 10 *", now)).toBeUndefined();
	expect(nextFire("bad", now)).toBeUndefined();
});

const finish = (
	turnId: string,
	answer: string,
	reason: "answer" | "aborted" = "answer",
) =>
	({
		answer,
		durationMs: 12_000,
		isAborted: reason === "aborted",
		turnId,
		reason,
		usage: {
			input_tokens: 50_000,
			output_tokens: 8_000,
			cache_creation_input_tokens: 0,
			// what the cache served stays out of recents's count
			cache_read_input_tokens: 900_000,
			model: "claude-opus-5-5",
		},
	}) as const;

test("a finished main turn that used tools lands under recents as one summarized line", async ($, on) => {
	const { ai, clock, shows } = await setup($, on);
	await $.prompt.submit({
		text: "최근 커밋 알려줘",
		wait: false,
		origin: { kind: "composer" },
	});
	await $.tool.call({ tool: "Read", file_path: "/x" });
	await $.turn.complete(finish("m1", "커밋했습니다: `0a6d2da`\n\n세부 내용"));
	expect(await shows(/^summarizing…$/)).toBe(true);
	expect(await shows(/^0s ago · 12s · 58k$/)).toBe(true);
	expect(await shows(/^📝 summarizing$/)).toBe(true);

	await clock.advance(1_500);
	expect(await shows(/^summary pane 커밋$/)).toBe(true);
	expect(await shows(/📝 summarizing/)).toBe(false);
	expect(await shows(/^\d+s ago · 12s · 58k$/)).toBe(true);
	expect(ai.prompt).toContain("최근 커밋 알려줘");
	expect(ai.prompt).toContain("커밋했습니다");
});

test("a reply with no tool use or an interrupted turn adds nothing to recents", async ($, on) => {
	const { clock, shows } = await setup($, on);
	await $.turn.complete(finish("m1", "네, 맞습니다."));
	await $.tool.call({ tool: "Read", file_path: "/x" });
	await $.turn.complete(finish("m2", "", "aborted"));
	await clock.advance(1_500);
	expect(await shows(/^no finished work yet$/)).toBe(true);
});

test("a summary the model cannot give falls back to the first line of the reply", async ($, on) => {
	const { ai, clock, shows } = await setup($, on);
	ai.text = undefined;
	await $.tool.call({ tool: "Read", file_path: "/x" });
	await $.turn.complete(finish("m1", "## 커밋했습니다: `0a6d2da`\n본문"));
	await clock.advance(1_500);
	expect(await shows(/^커밋했습니다: 0a6d2da$/)).toBe(true);
});

test("a denied or failed command shows in commands, with no box of its own", async ($, on) => {
	const { fail, shows } = await setup($, on);
	fail.Bash = { deny: "standalone sleep is blocked" };
	await $.tool.call({ tool: "Bash", command: "sleep 25" } as never);
	fail.Bash = { isError: true, result: null, text: "Exit code 1" };
	await $.tool.call({ tool: "Bash", command: "false" } as never);
	expect(await shows(/^■ sleep 25 {2}0s$/)).toBe(true);
	expect(await shows(/^✗ false {2}0s$/)).toBe(true);
	expect(await shows(/^alerts/)).toBe(false);
});

test("mcp lists servers newest first with calls, last tool and result", async ($, on) => {
	const { clock, fail, shows } = await setup($, on);
	expect(await shows(/^mcp$/)).toBe(false);
	await $.agent.spawn(
		spawn("이슈 조회", "general-purpose", { name: "issues" }),
	);
	await $.tool.call({ tool: "mcp__docs__read" } as never);
	fail.mcp__claude_ai_Google_Calendar__list_events = {
		isError: true,
		result: null,
		text: "auth",
	};
	await $.tool.call({
		tool: "mcp__claude_ai_Google_Calendar__list_events",
	} as never);
	fail.mcp__plugin_chat_chat__send_message = { deny: "blocked" };
	await $.tool.call({ tool: "mcp__plugin_chat_chat__send_message" } as never);
	await clock.advance(5_000);
	await $.tool.call({
		tool: "mcp__atlassian__searchJiraIssuesUsingJql",
	} as never);
	await $.tool.call({
		tool: "mcp__atlassian__executeRead",
		name: "getJiraIssueRemoteLinks",
		agentId: "a1",
	} as never);

	expect(await shows(/^mcp {2}1-3\/4$/)).toBe(true);
	expect(
		// beside skills the tool's name gives way
		await shows(/^✓ atlassian ×2 getJiraIssueRemoteLin… @issues 0s$/),
	).toBe(true);
	expect(await shows(/^■ chat ×1 send_message 5s$/)).toBe(true);
	expect(await shows(/^✗ Google_Calendar ×1 list_events 5s$/)).toBe(true);
	expect(await shows(/docs/)).toBe(false);
	// ▼ brings the fourth server into view, ▲ takes it back out
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		await ui.press({ key: "mcp-down" });
		expect(await ui.find({ text: /^mcp {2}2-4\/4$/ })).toBeDefined();
		expect(await ui.find({ text: /^✓ docs ×1 read 5s$/ })).toBeDefined();
		expect(await ui.find({ text: /atlassian ×/ })).toBeUndefined();
		await ui.press({ key: "mcp-up" });
		expect(await ui.find({ text: /docs/ })).toBeUndefined();
		await ui.unmount();
	}
});

test("rtk shows what it saved everywhere and in this project", async ($, on) => {
	const { rtk, shows } = await setup($, on, { rtk: RTK_GAIN });
	expect(rtk.calls).toEqual([
		["rtk", "gain", "-f", "json"],
		["rtk", "gain", "-p", "-f", "json"],
		["rtk", "gain", "--text"],
	]);
	// the project is the repository, not where the shell stands
	expect(rtk.cwds).toEqual([undefined, "/repo", undefined]);
	expect(await shows(/^rtk$/)).toBe(true);
	expect(
		await shows(
			/^all 849k saved 24\.9% ×12123 {2}project 33k saved 24\.0% ×429$/,
		),
	).toBe(true);

	// a render runs nothing; the end of a main turn reads again
	rtk.reply = RTK_GAIN.replace("849132", "851900");
	expect(rtk.calls.length).toBe(3);
	await $.turn.complete(finish("t1", ""));
	expect(await shows(/^all 852k saved 24\.9% ×12123 {2}project /)).toBe(true);

	// rtk gone since: the box goes with it
	rtk.reply = undefined;
	await $.turn.complete(finish("t2", ""));
	expect(await shows(/^rtk$/)).toBe(false);
});

test("no rtk box without rtk or with output that is not its JSON", async ($, on) => {
	const { rtk, shows } = await setup($, on);
	expect(rtk.calls.length).toBe(3);
	expect(await shows(/^rtk$/)).toBe(false);
	expect(await shows(/saved/)).toBe(false);

	// its list alone makes no box either
	rtk.text = RTK_TEXT;
	rtk.reply = "rtk: no data yet";
	await $.turn.complete(finish("t1", ""));
	expect(await shows(/^rtk$/)).toBe(false);
	expect(await shows(/^read /)).toBe(false);
});

test("rtk's list is read from its text: spaces, cut names, its own filters, any time, colors", () => {
	const rows = [
		{ name: "read", saved: "600.0K", pct: 91.4, count: 11031 },
		{ name: "git show v1.0.0:s...", saved: "150.0K", pct: 100, count: 1 },
		{ name: "grep", saved: "75.5K", pct: 30.1, count: 980 },
		{ name: "go test ./...", saved: "9.0K", pct: 97.7, count: 3 },
		{ name: "toml make build", saved: "812", pct: 12, count: 2 },
	];
	expect(rtkCommands(RTK_TEXT)).toEqual(rows);
	const colored = RTK_TEXT.replace(
		/rtk\S* [^\n]*?(?= {2})/g,
		"\u001b[1;36m$&\u001b[0m",
	)
		.replace(/[\d.]+%/g, "\u001b[32m$&\u001b[0m")
		.replace(/[█░]+/g, "\u001b[36m$&\u001b[0m");
	expect(colored).not.toBe(RTK_TEXT);
	expect(rtkCommands(colored)).toEqual(rows);
	// a command that itself reads like the columns after it
	expect(
		rtkCommands(" 1.  rtk seq 1 20 5%    7    1.5M   50.0%    2ms  ██████████"),
	).toEqual([{ name: "seq 1 20 5%", saved: "1.5M", pct: 50, count: 7 }]);
	for (const none of [
		"",
		RTK_GAIN,
		RTK_TEXT.slice(0, RTK_TEXT.indexOf("By Command")),
		"error: unexpected argument '--text' found",
	]) {
		expect(rtkCommands(none)).toEqual([]);
	}
});

test("a bar of rtk's list grows by eighths of a cell, one of any saving in sight", () => {
	expect(["812", "9.0K", "135.8M", "2.5B"].map(tokensOf)).toEqual([
		812, 9_000, 135_800_000, 2_500_000_000,
	]);
	for (const [share, drawn] of [
		[1, "██████████"],
		[0.5, "█████"],
		[0.25, "██▌"],
		[0.0125, "▏"],
		[0.000001, "▏"],
		[0, ""],
		// nothing saved at all
		[Number.NaN, ""],
	] as const) {
		expect([share, bar(share, 10)]).toEqual([share, drawn]);
	}
});

test("rtk lists the commands it saved most on under its totals, three at a time", async ($, on) => {
	const { rtk, shows } = await setup($, on, {
		rtk: RTK_GAIN,
		rtkText: RTK_TEXT,
	});
	const rows = [
		"read                 ██████████ 600.0K  91.4% ×11031",
		"git show v1.0.0:s... ██▌░░░░░░░ 150.0K 100.0%     ×1",
		"grep                 █▎░░░░░░░░  75.5K  30.1%   ×980",
		"go test ./...        ▏░░░░░░░░░   9.0K  97.7%     ×3",
		"toml make build      ▏░░░░░░░░░    812  12.0%     ×2",
	];
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		const inView = async () =>
			(await ui.findAll({ type: "Text", text: / [█▉▊▋▌▍▎▏░]{10} / })).map(
				(row) => row.text,
			);
		const totals = async () =>
			(await ui.findAll({ type: "Text", text: /^all .* {2}project .*$/ }))
				.length;
		expect(await ui.find({ text: /^rtk {2}1-3\/5$/ })).toBeDefined();
		expect(await inView()).toEqual(rows.slice(0, 3));
		for (const [key, from] of [
			["down", 1],
			["down", 2],
			["down", 2],
			["up", 1],
			["up", 0],
			["up", 0],
		] as const) {
			await ui.press({ key: `rtk-${key}` });
			expect(await inView()).toEqual(rows.slice(from, from + 3));
			expect(
				await ui.find({
					text: new RegExp(`^rtk {2}${from + 1}-${from + 3}/5$`),
				}),
			).toBeDefined();
			// which stay as the list moves
			expect(await totals()).toBe(1);
		}
		await ui.unmount();
	}
	// a render runs nothing
	expect(rtk.calls.length).toBe(3);

	// three fit, so there is nothing to scroll
	rtk.text = RTK_TEXT.replace(/^ [45]\..*\n/gm, "");
	await $.turn.complete(finish("t1", ""));
	expect(await shows(/^rtk {2}1-3\/3$/)).toBe(true);
	// a list it no longer gives leaves the totals as they were without one
	for (const [turn, text] of [
		["t2", undefined],
		["t3", "RTK Token Savings (Global Scope)\n"],
	] as const) {
		rtk.text = RTK_TEXT;
		await $.turn.complete(finish(`${turn}-before`, ""));
		expect(await shows(/^read /)).toBe(true);
		rtk.text = text;
		await $.turn.complete(finish(turn, ""));
		expect(await shows(/^rtk$/)).toBe(true);
		expect(await shows(/^rtk {2}/)).toBe(false);
		expect(await shows(/^read /)).toBe(false);
		expect(
			await shows(
				/^all 849k saved 24\.9% ×12123 {2}project 33k saved 24\.0% ×429$/,
			),
		).toBe(true);
	}
});

test("the header glows only while something runs", async ($, on) => {
	const { clock, header, shows } = await setup($, on);
	expect(await header()).toBe(C.mauve);
	await $.agent.spawn(spawn("PR 리뷰", "reviewer"));
	await clock.advance(100);
	expect(await header()).not.toBe(C.mauve);
	expect(await shows(/^🤖 1 agent$/)).toBe(true);
});

test("a turn the hint line says is running shows as working, redrawn as the main agent's critter steps", async ($, on) => {
	let invalidations = 0;
	on("ui.invalidate", (_, e, next) => {
		invalidations++;
		return next(e);
	});
	const { clock, header, shows } = await setup($, on);
	await $.command.run({ command: "summary", args: "" } as never);
	const hint = async (isWorking: boolean) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			...HINT,
			props: { ...HINT.props, isWorking },
		});
		await ui.unmount();
		await clock.advance(100);
	};
	expect(await shows(/working/)).toBe(false);

	await hint(true);
	invalidations = 0;
	await clock.advance(3_000);
	expect(await shows(/^⏳ working 3s$/)).toBe(true);
	expect(await header()).toBe(C.mauve);
	// four steps a second
	expect(invalidations).toBeGreaterThanOrEqual(11);
	expect(invalidations).toBeLessThanOrEqual(13);

	await hint(false);
	expect(await shows(/working/)).toBe(false);
});

test("scheduled lists the crons the last stop reported, only while there are some", async ($, on) => {
	on("classic.Stop", () => ({}));
	const { shows } = await setup($, on);
	expect(await shows(/^scheduled/)).toBe(false);

	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [
			{
				id: "b1",
				type: "shell",
				status: "running",
				description: "watch tests",
				command: "bun test --watch",
			},
			{
				id: "a1",
				type: "subagent",
				status: "running",
				description: "PR check",
				agent_type: "reviewer",
			},
		],
		session_crons: [
			{
				id: "c1",
				schedule: "*/10 * * * *",
				recurring: true,
				prompt: "/loop check deploy",
			},
		],
	});
	expect(await shows(/^scheduled {2}1-1\/1$/)).toBe(true);
	expect(await shows(/^↻ \d\d:\d0 in \d+m +\/loop check deploy$/)).toBe(true);
	// the shell draws in commands, the subagent nowhere
	expect(await shows(new RegExp(`^${SPIN} watch tests {2}bg 0s$`))).toBe(true);
	expect(await shows(/PR check/)).toBe(false);

	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [],
		session_crons: [],
	});
	expect(await shows(/^scheduled/)).toBe(false);
});

test("model time always shows, drawing a bar three rows high at most for every main turn", async ($, on) => {
	const { shows } = await setup($, on);
	expect(await shows(/^model time$/)).toBe(true);
	expect(await shows(/^no turn yet$/)).toBe(true);
	for (const [i, ms] of [1_000, 8_000, 4_000].entries()) {
		await $.turn.complete({ ...finish(`t${i}`, ""), durationMs: ms });
	}
	await $.turn.complete({ ...finish("t9", "", "aborted"), durationMs: 2_000 });
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
	});
	type Node = {
		props?: Record<string, unknown>;
		children?: (Node | string)[];
	};
	const kids = (n: Node | undefined) =>
		(n?.children ?? []).filter((c): c is Node => typeof c === "object");
	const textOf = (n: Node | string): string =>
		typeof n === "string" ? n : (n.children ?? []).map(textOf).join("");
	const box = kids((await ui.drawn()) as unknown as Node).find((b) =>
		textOf(b).startsWith("model time"),
	);
	const rows = kids(kids(kids(box).at(-1))[0]);
	expect(rows.map(textOf)).toEqual([" █  ", " █▄ ", "▃██▆"]);
	// no model seen: gray, the aborted one dim, and no name beside them
	expect(
		kids(rows[2]).map((p) => [
			textOf(p),
			p.props?.color,
			p.props?.dimColor === true,
		]),
	).toEqual([
		["▃██", C.overlay, false],
		["▆", C.overlay, true],
	]);
	expect(kids(kids(box).at(-1))).toHaveLength(1);
	await ui.unmount();
	expect(await shows(/^model time {2}4 turns · avg 4s · max 8s$/)).toBe(true);
	expect(await shows(/^no turn yet$/)).toBe(false);
	expect(await shows(/^recents$/)).toBe(true);
});

// the boxes while no cron is scheduled, in the order they stand
const BOXES = ["recents", "commands", "git", "skills", "model time"];

test("boxes stand by how often they are read", async ($, on) => {
	on("classic.Stop", () => ({}));
	const { rtk } = await setup($, on);
	const titles = async (
		surface: "terminal" | "desktop",
		bodyColumns: number,
	) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface,
			...PANE,
			props: { ...PANE.props, bodyColumns },
		});
		const found = (
			await ui.findAll({
				type: "Text",
				text: /^(scheduled|recents|commands|git|skills|mcp|rtk|model time)$/,
			})
		)
			.filter((t) => t.props.bold === true)
			.map((t) => t.text);
		await ui.unmount();
		return found;
	};
	// what runs next, what came of it, the repository, then statistics
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [60, 140]) {
			expect(await titles(surface, bodyColumns)).toEqual(BOXES);
		}
	}
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [],
		session_crons: [
			{ id: "c1", schedule: "0 9 * * *", recurring: true, prompt: "/standup" },
		],
	});
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [60, 140]) {
			expect(await titles(surface, bodyColumns)).toEqual([
				"scheduled",
				...BOXES,
			]);
		}
	}
	await $.tool.call({ tool: "mcp__docs__read" } as never);
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await titles(surface, 60)).toEqual([
			"scheduled",
			"recents",
			"commands",
			"git",
			"skills",
			"mcp",
			"model time",
		]);
	}
	rtk.reply = RTK_GAIN;
	await $.turn.complete(finish("t1", ""));
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await titles(surface, 60)).toEqual([
			"scheduled",
			"recents",
			"commands",
			"git",
			"skills",
			"mcp",
			"rtk",
			"model time",
		]);
	}
});

type Drawn = {
	type: string;
	props?: Record<string, unknown>;
	children?: (Drawn | string)[];
};

// the box titles under a node, in the order they stand
const titlesIn = (n: Drawn | string): string[] =>
	typeof n === "string"
		? []
		: n.type === "Text" &&
				n.props?.bold === true &&
				["scheduled", ...BOXES].includes(String(n.children?.[0]))
			? [String(n.children?.[0])]
			: (n.children ?? []).flatMap(titlesIn);

test("boxes stand in one column at any width", async ($, on) => {
	await setup($, on);
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [60, 100, 140]) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const root = (await ui.drawn()) as unknown as Drawn;
			await ui.unmount();
			expect(root.props?.width).toBe(bodyColumns);
			// each box a child of the root column, one under another
			expect(
				(root.children ?? [])
					.map(titlesIn)
					.filter((titles) => titles.length > 0),
			).toEqual(BOXES.map((title) => [title]));
		}
	}
});

test("no box is framed: a blank row and a title ruled to the pane's edge part it from the one above", async ($, on) => {
	await setup($, on);
	const text = (n: Drawn | string): string =>
		typeof n === "string" ? n : (n.children ?? []).map(text).join("");
	const all = (n: Drawn | string): Drawn[] =>
		typeof n === "string" ? [] : [n, ...(n.children ?? []).flatMap(all)];
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [60, 100]) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const root = (await ui.drawn()) as unknown as Drawn;
			await ui.unmount();
			// a frame costs a box a row more, and two cells of every row
			expect(
				all(root).filter((d) => d.props?.borderStyle !== undefined),
			).toEqual([]);
			const boxes = (root.children ?? []).filter(
				(c): c is Drawn => typeof c !== "string" && titlesIn(c).length > 0,
			);
			expect(boxes.flatMap(titlesIn)).toEqual(BOXES);
			for (const box of boxes) {
				// the blank row is under a box, so the first stands on the header
				expect(box.props?.marginBottom).toBe(1);
				expect(box.props?.marginTop).toBeUndefined();
				// the title, a gap, then the rule to the end of the pane's padding
				const [row] = (box.children ?? []) as Drawn[];
				const [title, rule] = (row?.children ?? []) as Drawn[];
				expect(text(rule ?? "")).toMatch(/^─+$/);
				expect(cells(text(title ?? "")) + 1 + cells(text(rule ?? ""))).toBe(
					bodyColumns - 2,
				);
			}
		}
	}
});

// a finished turn that used a tool, its summary landed
const finishOne = async (
	$: Engine,
	clock: { advance: (ms: number) => Promise<void> },
	id: string,
) => {
	await $.tool.call({ tool: "Read", file_path: "/x" });
	await $.turn.complete(finish(id, "done"));
	await clock.advance(1_500);
};

// a wheel tick over the pane body's row `row`, the window at the top of a
// tree taller than any drawn here
const wheel = ($: Engine, row: number) =>
	$.ui.scroll({
		component: "Pane",
		requestId: "summary",
		offset: 0,
		by: 1,
		bodyRows: 40,
		contentRows: 200,
		origin: { kind: "person" },
		pointer: { column: 5, row },
	});

// the pane drawn once on the terminal, where the wheel then finds the list
const draw = async ($: Engine, bodyColumns: number) => {
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
		props: { ...PANE.props, bodyColumns },
	});
	await ui.unmount();
};

const echo = async ($: Engine, n: number) => {
	for (const i of Array.from({ length: n }, (_, k) => k)) {
		await $.tool.call({ tool: "Bash", command: `echo ${i}` } as never);
	}
};

const SUMMARY_LONG =
	"요약이 길면 좁은 열에서 여러 줄로 나뉘고 아주아주긴단어도 칸 단위로 끊긴다";

test("a long summary takes one row of recents: a wheel under it finds the list, one over it moves the pane", async ($, on) => {
	const { ai, clock, historyAt, moves } = await setup($, on);
	ai.text = SUMMARY_LONG;
	await finishOne($, clock, "m1");
	// two commands more than the box shows: its first row goes down to 2
	await echo($, HISTORY_ROWS + 2);
	await draw($, 60);
	expect(wrap(SUMMARY_LONG, 60 - 2 - 2).length).toBeGreaterThan(1);
	// recents's title and its one item, a blank row and the commands title
	const top = 2 + 1 + 1 + 1 + 1;

	// the summary, and the row above the list: the pane moves
	for (const row of [3, top - 1]) {
		await wheel($, row);
	}
	expect(moves).toHaveLength(2);
	expect(historyAt()).toBe(0);

	await wheel($, top);
	await wheel($, top + HISTORY_ROWS - 1);
	expect(historyAt()).toBe(2);
	expect(moves).toHaveLength(2);
});

test("with crons scheduled, the list moves down by scheduled's rows", async ($, on) => {
	on("classic.Stop", () => ({}));
	const { historyAt, moves } = await setup($, on);
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [],
		session_crons: ["c", "d", "e", "f"].map((id) => ({
			id,
			schedule: "*/10 * * * *",
			recurring: true,
			prompt: `/loop ${id}`,
		})),
	});
	await echo($, HISTORY_ROWS + 1);
	await draw($, 100);
	// scheduled: title, three crons, a blank row; recents of no work
	const top = 2 + 5 + 3 + 1;

	await wheel($, top - 1);
	expect(moves).toHaveLength(1);
	await wheel($, top);
	expect(historyAt()).toBe(1);
	expect(moves).toHaveLength(1);
});

test("agents at work, drawn under it, leave the list where it was", async ($, on) => {
	const { historyAt, moves } = await setup($, on);
	for (const name of ["one", "two", "three"]) {
		await $.agent.spawn(spawn(name, "general-purpose", { name }));
	}
	await echo($, HISTORY_ROWS + 1);
	await draw($, 60);
	// recents of no work
	const top = 2 + 3 + 1;

	await wheel($, top - 1);
	expect(moves).toHaveLength(1);
	await wheel($, top);
	expect(historyAt()).toBe(1);
	expect(moves).toHaveLength(1);
});

test("wrap breaks at spaces by terminal cells, a wide character taking two", () => {
	expect(wrap("a bb ccc", 4)).toEqual(["a bb", "ccc"]);
	expect(wrap("a  bb", 10)).toEqual(["a bb"]);
	// a word wider than a line is cut by cells
	expect(wrap("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
	expect(wrap("ab abcdefgh", 4)).toEqual(["ab", "abcd", "efgh"]);
	// one that fits a line of its own is not
	expect(wrap("ab cdef", 4)).toEqual(["ab", "cdef"]);
	expect(wrap("한글 한글한글", 5)).toEqual(["한글", "한글", "한글"]);
	expect(wrap("가".repeat(60), 38).map((l) => l.length)).toEqual([
		19, 19, 19, 3,
	]);
	expect(wrap("", 10)).toEqual([""]);
	for (const line of wrap("요약이 길면 좁은 열에서 여러 줄로 나뉜다", 9)) {
		expect(cells(line)).toBeLessThanOrEqual(9);
	}
});

test("recents gives each item one row, a long summary taking the place of its tokens, then its time", async ($, on) => {
	const { ai, clock } = await setup($, on);
	const middle = "요약이 조금 길면 뒤에 붙는 토큰부터 뺀다";
	const long =
		"요약이 아주 길면 토큰과 걸린 시간을 모두 빼고도 자리가 모자라 마지막에는 요약 끝을 줄임표로 자른다";
	for (const [i, text] of ["짧은 요약", middle, long].entries()) {
		ai.text = text;
		await finishOne($, clock, `m${i}`);
	}
	for (const surface of ["terminal", "desktop"] as const) {
		for (const [bodyColumns, expected] of [
			[
				60,
				[
					/^✓ 요약이 아주 길면 .+… {2}\d+s ago$/,
					/^✓ 요약이 조금 .+ 뺀다 {2}\d+s ago · 12s$/,
					/^✓ 짧은 요약 {2}\d+s ago · 12s · 58k$/,
				],
			],
			[
				140,
				[
					/^✓ 요약이 아주 길면 .+ 자른다 {2}\d+s ago · 12s · 58k$/,
					/^✓ 요약이 조금 .+ 뺀다 {2}\d+s ago · 12s · 58k$/,
					/^✓ 짧은 요약 {2}\d+s ago · 12s · 58k$/,
				],
			],
		] as const) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const rows = (
				await ui.findAll({ type: "Text", text: /^✓ .*(요약).* ago/ })
			).map((d) => d.text);
			await ui.unmount();
			expect(rows).toHaveLength(3);
			for (const [i, row] of rows.entries()) {
				expect(row).toMatch(expected[i] ?? /never/);
				expect(cells(row)).toBeLessThanOrEqual(bodyColumns - 2);
			}
		}
	}
});

test("model time draws the latest turns that fit the pane", async ($, on) => {
	await setup($, on);
	for (const i of Array.from({ length: 70 }, (_, n) => n)) {
		await $.turn.complete({
			...finish(`t${i}`, ""),
			durationMs: 1_000 + i * 100,
		});
	}
	const spark = async (
		surface: "terminal" | "desktop",
		bodyColumns: number,
	) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface,
			...PANE,
			props: { ...PANE.props, bodyColumns },
		});
		// the bars' last row, where every turn has some
		const found = await ui.find({
			type: "Text",
			text: /^[▁▂▃▄▅▆▇█]{20,}$/,
		});
		await ui.unmount();
		return found?.text ?? "";
	};

	for (const surface of ["terminal", "desktop"] as const) {
		// 140 cells hold every turn inside the pane's padding, 60 the latest 58
		const wide = await spark(surface, 140);
		expect(wide).toHaveLength(70);
		const narrow = await spark(surface, 60);
		expect(narrow).toHaveLength(60 - 2);
		expect(wide.endsWith(narrow)).toBe(true);
	}
});

test("skills shows the latest three runs, its title their place among all", async ($, on) => {
	const { shows } = await setup($, on);
	expect(await shows(/^skills$/)).toBe(true);
	for (const i of [1, 2, 3, 4, 5]) {
		await $.prompt.submit({
			text: "/jira list",
			wait: false,
			origin: { kind: "composer" },
		});
		for await (const _ of $.turn.step({
			turnId: `t${i}`,
			index: 0,
			model: "claude-sonnet-5-5",
			messageCount: 1,
		})) {
		}
		await $.turn.complete(finish(`t${i}`, ""));
		// given with nothing to scroll too
		expect(
			await shows(new RegExp(`^skills {2}1-${Math.min(i, 3)}/${i}$`)),
		).toBe(true);
	}
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
	});
	expect(
		await ui.findAll({ type: "Text", text: /^✓ jira sonnet-5-5/ }),
	).toHaveLength(3);
	await ui.unmount();
	expect(await shows(/^✓ jira/)).toBe(true);
});

test("git shows the branch, what is uncommitted and the commits not pushed", async ($, on) => {
	const { clock, git, shows } = await setup($, on);
	// the mock clock stands at 1000 s
	git.status = "## main...origin/main [ahead 1]\n M hooks/register.tsx\n";
	git.log = "8908b32\t880\tadd matrix rain\n4f888fe\t400\tupdate skill\n";
	await $.command.run({ command: "summary", args: "" } as never);
	expect(
		await shows(/^git +main → origin\/main · 1 uncommitted · ↑1 ↓0$/),
	).toBe(true);
	expect(await shows(/^↑ 8908b32 add matrix rain {2}2m ago$/)).toBe(true);
	expect(await shows(/^✓ 4f888fe update skill {2}10m ago$/)).toBe(true);

	// pushed from another terminal: the pane catches up on its own, within a minute
	git.status = "## main...origin/main\n";
	await clock.advance(59_000);
	expect(await shows(/· 1 uncommitted · ↑1 ↓0$/)).toBe(true);
	await clock.advance(1_000);
	expect(
		await shows(/^git +main → origin\/main · 0 uncommitted · ↑0 ↓0$/),
	).toBe(true);
	expect(await shows(/^✓ 8908b32/)).toBe(true);

	git.status = "## feature\n";
	await clock.advance(60_000);
	expect(await shows(/^git +feature \(no upstream\) · 0 uncommitted$/)).toBe(
		true,
	);

	// a rename and an untracked file count a line each
	git.status = "## feature\nR  a.ts -> b.ts\n?? c.ts\n M d.ts\n";
	await clock.advance(60_000);
	expect(await shows(/^git +feature \(no upstream\) · 3 uncommitted$/)).toBe(
		true,
	);
});

// The engine refuses a whole tree for one control character in a text child,
// and the pane then draws nothing: a squash-merge title pasted with ^C in it
// emptied the pane in every session of that repository.
test("a control character in a commit subject is left out, the pane still drawing", async ($, on) => {
	const { git, shows } = await setup($, on);
	git.status = "## main...origin/main\n";
	git.log = [
		"3f2a9c1\t880\tbump the chart\u0003 (#12)",
		"8908b32\t400\t\u001b[31mred\u001b[0m \u009bfix\u007f",
		"",
	].join("\n");
	await $.command.run({ command: "summary", args: "" } as never);
	expect(await shows(/^✓ 3f2a9c1 bump the chart \(#12\) {2}2m ago$/)).toBe(
		true,
	);
	expect(await shows(/^✓ 8908b32 red fix {2}10m ago$/)).toBe(true);
	expect(await shows(/^recents$/)).toBe(true);
	expect(await shows(/^model time$/)).toBe(true);
});

test("a git line too long for the title's row goes under it, the rule kept", async ($, on) => {
	const { git } = await setup($, on);
	git.status = "## main...origin/main [ahead 1]\n M hooks/register.tsx\n";
	git.log = "8908b32\t880\tadd matrix rain\n";
	await $.command.run({ command: "summary", args: "" } as never);
	const line = "main → origin/main · 1 uncommitted · ↑1 ↓0";
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [40, 100]) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const isUnder = bodyColumns === 40;
			// the rule in git's color: after the title alone at 40, where the
			// line beside it would leave the rule no cell; after both at 100
			const rule = (await ui.findAll({ type: "Text", text: /^─+$/ })).find(
				(r) => r.props.color === C.peach,
			);
			expect(rule?.text).toHaveLength(
				bodyColumns - 2 - "git".length - 1 - (isUnder ? 0 : 2 + cells(line)),
			);
			const shows = async (text: RegExp) =>
				(await ui.find({ text })) !== undefined;
			expect(
				await shows(/^git {2}main → origin\/main · 1 uncommitted · ↑1 ↓0$/),
			).toBe(!isUnder);
			// under the title the line has rows of its own, wrapped to the pane,
			// the two spaces gone
			const texts = (await ui.findAll({ type: "Text" })).map((d) => d.text);
			for (const row of wrap(line, bodyColumns - 2)) {
				expect(texts.includes(row)).toBe(isUnder);
			}
			await ui.unmount();
		}
	}
});

test("recents lists five rows, scheduled three at most", async ($, on) => {
	on("classic.Stop", () => ({}));
	await setup($, on);
	for (const i of [1, 2, 3, 4, 5, 6, 7]) {
		await $.tool.call({ tool: "Read", file_path: "/x" });
		await $.turn.complete(finish(`m${i}`, `작업 ${i} 끝`));
	}
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [],
		session_crons: ["c", "d", "e", "f"].map((id) => ({
			id,
			schedule: "*/10 * * * *",
			recurring: true,
			prompt: `/loop ${id}`,
		})),
	});
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
	});
	const rows = async (text: RegExp) =>
		(await ui.findAll({ type: "Text", text })).length;
	expect(await rows(/^\d+s ago · /)).toBe(5);
	const summaries = await ui.findAll({ type: "Text", text: /^summarizing…$/ });
	// the newest stands out by bold alone: no row is dimmed, so none fades
	expect(
		summaries.map((s) => [s.props.bold, s.props.dimColor ?? false]),
	).toEqual([[true, false], ...Array(4).fill([false, false])]);
	expect(await rows(/^scheduled {2}1-3\/4$/)).toBe(1);
	expect(await rows(/^↻ /)).toBe(3);
	expect(await rows(/^↻ .*\/loop f$/)).toBe(0);
	await ui.press({ key: "crons-down" });
	expect(await rows(/^scheduled {2}2-4\/4$/)).toBe(1);
	expect(await rows(/^↻ .*\/loop f$/)).toBe(1);
	expect(await rows(/^↻ .*\/loop c$/)).toBe(0);
	// past the end it stays put
	await ui.press({ key: "crons-down" });
	expect(await rows(/^scheduled {2}2-4\/4$/)).toBe(1);
	await ui.unmount();
});

test("/summary help tells how to bind a shortcut while none is bound", async ($, on) => {
	const { panes, shows } = await setup($, on);
	expect(await shows(/^ \/summary help $/)).toBe(true);
	expect(await shows(/^ tabs$/)).toBe(false);
	// the pane footer says how to set the shortcuts up, Claude included
	expect(await shows(/^⚠ shortcuts not set · you can ask Claude/)).toBe(true);
	expect(await shows(/"Chat": "ctrl\+x s": "command:summary"/)).toBe(true);
	expect(await shows(/"Chat": "ctrl\+x h": "command:panes"/)).toBe(true);
	expect(await shows(/"Global": "ctrl\+<": "pane:previous"/)).toBe(true);
	const { text } = await $.command.run({
		command: "summary",
		args: "help",
	} as never);
	expect(text).toMatch(/^\/summary {2}open or close the summary pane$/m);
	expect(text).toContain("Shortcuts are not registered by the mod");
	expect(text).toContain(
		'Ask Claude "set up shortcuts per the summary mod README"',
	);
	expect(text).toContain('"ctrl+x s": "command:summary"');
	expect(text).toContain('"ctrl+x h": "command:panes"');
	expect(text).toContain('"ctrl+<": "pane:previous", "ctrl+>": "pane:next"');
	expect(panes).toEqual([]);
});

test("/summary help names the bound key and leaves the setup out", async ($, on) => {
	bindChord(on);
	const { shows } = await setup($, on);
	const { text } = await $.command.run({
		command: "summary",
		args: "help",
	} as never);
	expect(text).toMatch(
		/^\/summary {2}open or close the summary pane \(ctrl\+x s\)$/m,
	);
	expect(text).toMatch(/^ctrl\+< ctrl\+> {2}previous\/next pane tab$/m);
	expect(text).toMatch(
		/^\/panes {2}hide or show every mod pane at once \(ctrl\+x h\)$/m,
	);
	expect(text).not.toContain("keybindings.json");
	expect(await shows(/shortcuts not set/)).toBe(false);
	expect(await shows(/^ ctrl\+x h $/)).toBe(true);
	expect(await shows(/^ hide all$/)).toBe(true);
});

test("the pane footer names the keys bound to pane:previous and pane:next", async ($, on) => {
	on("env.get", () => ({ value: "/home/me" }));
	on("fs.read", () => ({
		value: JSON.stringify({
			bindings: [
				{
					context: "Global",
					bindings: { "ctrl+<": "pane:previous", "ctrl+>": "pane:next" },
				},
			],
		}),
	}));
	const { shows } = await setup($, on);
	expect(await shows(/^ ctrl\+< ctrl\+> $/)).toBe(true);
	expect(await shows(/^ tabs$/)).toBe(true);
	// only the toggle and hide keys are still missing, so only their lines
	expect(await shows(/"Chat": "ctrl\+x s"/)).toBe(true);
	expect(await shows(/"Chat": "ctrl\+x h"/)).toBe(true);
	expect(await shows(/"Global": "ctrl\+<"/)).toBe(false);
});

test("an interactive session opens the pane at start, once, not on a reload", async ($, on) => {
	const { opened, panes } = await setup($, on);
	expect(opened).toEqual([]);
	const start = () =>
		$.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
	await start();
	expect(panes).toEqual(["summary"]);
	await $.command.run({ command: "summary", args: "" } as never);
	await start();
	expect(opened).toEqual(["summary"]);
	expect(panes).toEqual([]);
});

test("a split-pane teammate leaves the pane closed at start", async ($, on) => {
	const { panes } = await setup($, on, {
		ps: "claude --agent-id scout@team --parent-session-id s1\n",
	});
	await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
	expect(panes).toEqual([]);
	await $.command.run({ command: "summary", args: "" } as never);
	expect(panes).toEqual(["summary"]);
});

test("an agent started in a side pane leaves the pane closed at start", async ($, on) => {
	const { panes } = await setup($, on, { ps: "claude --agent reviewer\n" });
	await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
	expect(panes).toEqual([]);
});

test("--agents agent definitions still open the pane at start", async ($, on) => {
	const { panes } = await setup($, on, {
		ps: `claude --agents {"x":{"prompt":"p"}}\n`,
	});
	await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
	expect(panes).toEqual(["summary"]);
});

test("/summary opens and closes the pane without a keybinding", async ($, on) => {
	const { panes } = await setup($, on);
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...HINT,
	});
	expect(await ui.find({ text: /^\/summary$/ })).toBeDefined();
	expect(await ui.find({ key: "toggle" })).toBeUndefined();
	await ui.unmount();
	// no text, so a "command:summary" shortcut leaves nothing in the transcript
	expect(
		(await $.command.run({ command: "summary", args: "" } as never)).text,
	).toBeUndefined();
	expect(panes).toEqual(["summary"]);
	expect(
		(await $.command.run({ command: "summary", args: "" } as never)).text,
	).toBeUndefined();
	expect(panes).toEqual([]);
});

test("/panes hides the pane and shows it again only if it was open", async ($, on) => {
	// below every hook the engine prints that no hook answered
	let unanswered = 0;
	on("command.run", { command: "panes" }, () => {
		unanswered++;
		return { text: "unanswered" };
	});
	const { panes } = await setup($, on);
	const toggle = () => $.command.run({ command: "summary", args: "" } as never);
	const hideAll = async () =>
		(await $.command.run({ command: "panes", args: "" } as never)).text;
	await toggle();
	expect(panes).toEqual(["summary"]);
	// no text, so a "command:panes" shortcut leaves nothing in the transcript
	expect(await hideAll()).toBeUndefined();
	expect(panes).toEqual([]);
	expect(await hideAll()).toBeUndefined();
	expect(panes).toEqual(["summary"]);
	// closed before the hide, it stays closed on the show
	await toggle();
	await hideAll();
	await hideAll();
	expect(panes).toEqual([]);
	// opened by hand while hidden, the show leaves it open
	await hideAll();
	await toggle();
	await hideAll();
	expect(panes).toEqual(["summary"]);
	expect(unanswered).toBe(0);
});

test("/panes passes the run on while another mod holds it", async ($, on) => {
	let passed = 0;
	on("command.run", { command: "panes" }, () => {
		passed++;
		return {};
	});
	const { panes } = await setup($, on, { holder: "rule-guard" });
	await $.command.run({ command: "summary", args: "" } as never);
	await $.command.run({ command: "panes", args: "" } as never);
	expect(panes).toEqual([]);
	expect(passed).toBe(1);
});

test("the toggle hint names the chord bound to command:summary", async ($, on) => {
	bindChord(on);
	await setup($, on);
	const ui = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...HINT,
	});
	expect(await ui.find({ text: /^ctrl\+x s summary$/ })).toBeDefined();
	await ui.unmount();
	const pane = await $.ui.mount({
		plugin: "summary",
		surface: "terminal",
		...PANE,
	});
	expect(await pane.find({ text: /^ ctrl\+x s $/ })).toBeDefined();
	await pane.unmount();
});

const GITHUB = "remote.origin.url git@github.com:me/repo.git\n";

const ci = (state: string | null) => ({
	commits: {
		nodes: [
			{ commit: { statusCheckRollup: state === null ? null : { state } } },
		],
	},
});

const prReply = (pr: object = {}, nodes?: object[]) =>
	JSON.stringify({
		data: {
			viewer: { login: "me" },
			repository: {
				pullRequests: {
					nodes: nodes ?? [
						{
							number: 12,
							url: "https://github.com/me/repo/pull/12",
							isDraft: false,
							reviewDecision: null,
							isCrossRepository: false,
							headRepositoryOwner: { login: "me" },
							latestReviews: { nodes: [] },
							reviewThreads: { nodes: [] },
							...ci(null),
							...pr,
						},
					],
				},
			},
		},
	});

const paneShows = async ($: Engine, text: RegExp) => {
	const seen = [];
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		seen.push((await ui.find({ text })) !== undefined);
		await ui.unmount();
	}
	expect(seen[0]).toBe(seen[1]);
	return seen[0];
};

test("an approved PR whose CI passed says to merge it in the web UI", async ($, on) => {
	const { clock, gh } = await setup($, on, {
		status: "## feature...origin/feature\n",
		gh: {
			remote: GITHUB,
			reply: prReply({
				reviewDecision: "APPROVED",
				...ci("SUCCESS"),
				reviewThreads: {
					nodes: [
						{ isResolved: false },
						{ isResolved: true },
						{ isResolved: false },
					],
				},
			}),
		},
	});
	await clock.settle();
	expect(gh.calls).toHaveLength(1);
	expect(gh.calls[0]?.slice(0, 11)).toEqual([
		"gh",
		"api",
		"graphql",
		"--hostname",
		"github.com",
		"-f",
		"owner=me",
		"-f",
		"name=repo",
		"-f",
		"branch=feature",
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		expect(
			await ui.find({ text: /^PR #12 ✅ approved · CI ✔ · 💬 2 unresolved$/ }),
		).toBeDefined();
		expect(
			await ui.find({ text: /^⇢ ready: merge it in the web UI$/ }),
		).toBeDefined();
		const links = await ui.findAll({ type: "Link" });
		expect(links.map((l) => l.props.href)).toEqual([
			"https://github.com/me/repo/pull/12",
		]);
		await ui.unmount();
	}

	// no review rule: an approval with no change request is an approval, no CI
	// is no failure
	gh.reply = prReply({ latestReviews: { nodes: [{ state: "APPROVED" }] } });
	await $.tool.call({ tool: "Bash", command: "git push" } as never);
	await clock.settle();
	expect(await paneShows($, /^PR #12 ✅ approved$/)).toBe(true);
	expect(await paneShows($, /merge it in the web UI/)).toBe(true);
});

test("a change request, a draft or CI not passed shows no merge hint", async ($, on) => {
	const { clock, gh } = await setup($, on, {
		status: "## feature\n",
		gh: { remote: GITHUB },
	});
	const cases: [object, RegExp][] = [
		[
			{ reviewDecision: "CHANGES_REQUESTED", ...ci("SUCCESS") },
			/^PR #12 ❌ changes requested · CI ✔$/,
		],
		[
			{
				latestReviews: {
					nodes: [{ state: "APPROVED" }, { state: "CHANGES_REQUESTED" }],
				},
			},
			/^PR #12 ❌ changes requested$/,
		],
		[
			{ isDraft: true, reviewDecision: "APPROVED" },
			/^PR #12 ✎ draft · ✅ approved$/,
		],
		[
			{ reviewDecision: "APPROVED", ...ci("FAILURE") },
			/^PR #12 ✅ approved · CI ✗ failed$/,
		],
		[
			{ reviewDecision: "APPROVED", ...ci("PENDING") },
			/^PR #12 ✅ approved · CI ⋯ running$/,
		],
		[
			{ reviewDecision: "REVIEW_REQUIRED", ...ci("SUCCESS") },
			/^PR #12 👀 review required · CI ✔$/,
		],
		[
			{ latestReviews: { nodes: [{ state: "COMMENTED" }] } },
			/^PR #12 👀 review required$/,
		],
	];
	for (const [pr, row] of cases) {
		gh.reply = prReply(pr);
		await $.tool.call({ tool: "Bash", command: "gh pr view" } as never);
		await clock.settle();
		expect(await paneShows($, row)).toBe(true);
		expect(await paneShows($, /merge it in the web UI/)).toBe(false);
	}
});

test("no open PR, a failing gh, someone else's fork or no GitHub remote draws no PR row", async ($, on) => {
	const { clock, gh } = await setup($, on, {
		status: "## main...origin/main\n",
		gh: { remote: GITHUB, reply: prReply({}, []) },
	});
	const refresh = async () => {
		await $.tool.call({ tool: "Bash", command: "gh pr list" } as never);
		await clock.settle();
	};
	await clock.settle();
	expect(gh.calls).toHaveLength(1);
	expect(await paneShows($, /PR #/)).toBe(false);

	gh.reply = prReply({
		isCrossRepository: true,
		headRepositoryOwner: { login: "stranger" },
	});
	await refresh();
	expect(await paneShows($, /PR #/)).toBe(false);

	// a PR from one's own fork is one's own
	gh.reply = prReply({
		isCrossRepository: true,
		headRepositoryOwner: { login: "me" },
	});
	await refresh();
	expect(await paneShows($, /^PR #12 /)).toBe(true);

	gh.exitCode = 1;
	gh.reply = "";
	await refresh();
	expect(await paneShows($, /PR #/)).toBe(false);

	gh.exitCode = 0;
	gh.reply = prReply();
	gh.remote = "remote.origin.url /srv/git/repo.git\n";
	const calls = gh.calls.length;
	await refresh();
	expect(gh.calls).toHaveLength(calls);
	expect(await paneShows($, /PR #/)).toBe(false);
});

test("the PR is read at most once a minute at turn ends, at once after a push, gh pr or a checkout", async ($, on) => {
	const { clock, fail, gh, git, writes } = await setup($, on, {
		status: "## feature\n",
		gh: { remote: GITHUB, reply: prReply() },
	});
	const bash = async (command: string) => {
		await $.tool.call({ tool: "Bash", command } as never);
		await clock.settle();
	};
	const end = async (id: string) => {
		await $.turn.complete(finish(id, "done"));
		await clock.settle();
	};
	await clock.settle();
	expect(gh.calls).toHaveLength(1);
	expect(await paneShows($, /^PR #12 👀 review required$/)).toBe(true);

	await end("m1");
	await clock.advance(59_000);
	await end("m2");
	expect(gh.calls).toHaveLength(1);
	await clock.advance(1_000);
	await end("m3");
	expect(gh.calls).toHaveLength(2);
	// the same PR again writes nothing
	expect(writes.filter((k) => k === "pr")).toHaveLength(1);

	await bash("git -C /repo push -u origin feature");
	expect(gh.calls).toHaveLength(3);
	await bash("gh pr create --fill");
	expect(gh.calls).toHaveLength(4);
	await bash("git status");
	fail.Bash = { deny: "not now" };
	await bash("git push");
	delete fail.Bash;
	expect(gh.calls).toHaveLength(4);

	// checked out elsewhere: the old branch's PR goes at once, the next turn end
	// reads the new one's
	git.status = "## other\n";
	await $.command.run({ command: "summary", args: "" } as never);
	expect(await paneShows($, /PR #/)).toBe(false);
	await end("m4");
	expect(gh.calls).toHaveLength(5);
	expect(gh.calls[4]).toContain("branch=other");
	expect(await paneShows($, /^PR #12 /)).toBe(true);
});

test("the PR is read from the remote gh would pick, on its own host", () => {
	expect(
		remoteRepo(
			"remote.origin.url git@github.example.com:me/fork.git\n" +
				"remote.upstream.url https://github.example.com/team/repo.git\n",
		),
	).toEqual({ host: "github.example.com", owner: "team", name: "repo" });
	expect(
		remoteRepo("remote.mine.url ssh://git@github.com:22/me/repo\n"),
	).toEqual({ host: "github.com", owner: "me", name: "repo" });
	expect(remoteRepo("remote.origin.url /srv/git/repo.git\n")).toBeUndefined();
	expect(remoteRepo("")).toBeUndefined();
});

test("the main agent has a card with no subagent there: at rest, then at what its turn does", async ($, on) => {
	const { clock } = await setup($, on);
	await $.command.run({ command: "summary", args: "" } as never);
	const hint = async (isWorking: boolean) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			...HINT,
			props: { ...HINT.props, isWorking },
		});
		await ui.unmount();
		await clock.advance(100);
	};
	const says = async (...texts: RegExp[]) => {
		for (const surface of ["terminal", "desktop"] as const) {
			const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
			for (const text of [/^main$/, ...texts]) {
				expect([text, (await ui.find({ type: "Text", text }))?.text]).toEqual([
					text,
					expect.any(String),
				]);
			}
			await ui.unmount();
		}
	};
	const prompt = (text: string, kind: string) =>
		$.prompt.submit({ text, wait: false, origin: { kind } } as never);

	await says(/^agents {2}1 idle$/, /^snoozing$/);

	await prompt("fix the pane\nand test it", "composer");
	await hint(true);
	await clock.advance(5_000);
	await says(
		/^agents {2}1 running$/,
		/^fix the pane$/,
		/^(pondering|daydreaming|brewing)\.+ *$/,
		/^5s /,
	);
	await $.tool.call({ tool: "Bash", command: "ls" } as never);
	await says(/^(hammering|crunching|tinkering)\.+ * Bash$/);
	// a notification is no one's ask
	await prompt("<task-notification></task-notification>", "task-notification");
	await says(/^fix the pane$/);

	await hint(false);
	await $.turn.complete({ ...finish("t1", "done"), durationMs: 65_000 });
	await says(/^agents {2}1 idle$/, /^snoozing$/, /^1m05s /);
	// the next turn begins with no tool
	await hint(true);
	await says(/^(pondering|daydreaming|brewing)\.+ *$/);
});

test("recents scrolls through ten items by its arrows and the wheel, the pane past either end", async ($, on) => {
	const { ai, clock, moves } = await setup($, on);
	for (let i = 1; i <= 12; i++) {
		ai.text = `work ${i} done`;
		await finishOne($, clock, `m${i}`);
	}
	const view = async (surface: "terminal" | "desktop") => {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		const texts = await ui.findAll({ type: "Text", text: /^work \d+ done$/ });
		const title = await ui.find({ type: "Text", text: /^recents/ });
		await ui.unmount();
		return [
			/\d+-\d+\/\d+/.exec(title?.text ?? "")?.[0],
			...texts.map((d) => Number(/\d+/.exec(d.text)?.[0])),
		];
	};
	const shows = async (...expected: unknown[]) => {
		for (const surface of ["terminal", "desktop"] as const) {
			expect(await view(surface)).toEqual(expected);
		}
	};
	await shows("1-5/10", 12, 11, 10, 9, 8);

	for (const surface of ["terminal", "desktop"] as const) {
		for (const [key, expected] of [
			["recents-down", ["2-6/10", 11, 10, 9, 8, 7]],
			["recents-up", ["1-5/10", 12, 11, 10, 9, 8]],
		] as const) {
			const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
			await ui.press({ key });
			await ui.unmount();
			await shows(...expected);
		}
	}

	// header, rule and title above; five items of a row each
	const top = 3;
	const bottom = top + 5 - 1;
	for (const row of [top - 1, bottom + 1]) {
		await wheel($, row);
	}
	expect(moves.splice(0)).toHaveLength(2);
	await wheel($, top);
	await wheel($, bottom);
	expect(moves).toHaveLength(0);
	await shows("3-7/10", 10, 9, 8, 7, 6);

	// what is in view stays as new work comes in
	ai.text = "work 13 done";
	await finishOne($, clock, "m13");
	await shows("4-8/10", 10, 9, 8, 7, 6);

	await wheel($, top);
	await wheel($, top);
	await shows("6-10/10", 8, 7, 6, 5, 4);
	expect(moves).toHaveLength(0);
	await wheel($, top);
	expect(moves).toHaveLength(1);
});

test("a commit subject too long for its row is cut, the time after it kept", async ($, on) => {
	const { git } = await setup($, on);
	git.status = "## main...origin/main\n";
	git.log = `8908b32\t880\t${"커밋 제목 ".repeat(20).trim()}\n`;
	await $.command.run({ command: "summary", args: "" } as never);
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [40, 60, 100]) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const row = await ui.find({ type: "Text", text: /^✓ 8908b32/ });
			await ui.unmount();
			expect(row?.text).toMatch(/^✓ 8908b32 커밋 .*… {2}2m ago$/);
			// a wide character may leave the last cell
			expect(cells(row?.text ?? "")).toBeLessThanOrEqual(bodyColumns - 2);
			expect(cells(row?.text ?? "")).toBeGreaterThanOrEqual(bodyColumns - 3);
		}
	}
});

test("model time colors each turn's bar by its model, the models named beside them", async ($, on) => {
	await setup($, on);
	const turn = async (id: string, model: string, reason?: "aborted") => {
		for await (const _ of $.turn.step({
			turnId: id,
			index: 0,
			model,
			effort: "high",
			messageCount: 1,
		})) {
		}
		await $.turn.complete({ ...finish(id, "", reason), durationMs: 8_000 });
	};
	await turn("t1", "claude-haiku-5-5");
	await turn("t2", "claude-sonnet-5-6");
	await turn("t3", "claude-opus-5-6");
	await turn("t4", "claude-opus-5-6");
	await turn("t5", "claude-opus-5-6", "aborted");
	await turn("t6", "claude-fable-5-2");
	const colors = [C.teal, C.blue, C.peach, C.mauve];
	expect(new Set(colors).size).toBe(4);

	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		const bars = (await ui.findAll({ type: "Text", text: /^█+$/ })).filter(
			(d) => d.children?.length === 1 && d.props.color !== undefined,
		);
		const names = await ui.findAll({
			type: "Text",
			text: /^(fable|opus|sonnet|haiku)$/,
		});
		// the names stand at the pane's edge, however few the bars
		const [row] = (await ui.findAll({ type: "Box" })).filter(
			(d) => d.props.justifyContent === "space-between" && /█/.test(d.text),
		);
		expect(row?.text).toMatch(/█.*fable.*haiku.*opus.*sonnet$/s);
		await ui.unmount();
		const pieces = [
			["█", C.teal, false],
			["█", C.blue, false],
			["██", C.peach, false],
			["█", C.peach, true],
			["█", C.mauve, false],
		];
		expect(
			bars
				.slice(0, 15)
				.map((d) => [d.text, d.props.color, d.props.dimColor === true]),
		).toEqual([...pieces, ...pieces, ...pieces]);
		// the biggest first, three rows, the fourth beside the first
		expect(names.map((d) => [d.text, d.props.color])).toEqual([
			["fable", C.mauve],
			["haiku", C.teal],
			["opus", C.peach],
			["sonnet", C.blue],
		]);
	}
});

test("model time draws the subagents' turns too, the main card keeping its own time", async ($, on) => {
	const { shows } = await setup($, on);
	for await (const _ of $.turn.step({
		turnId: "t1",
		index: 0,
		model: "claude-opus-5-6",
		messageCount: 1,
	})) {
	}
	await $.turn.complete({ ...finish("t1", ""), durationMs: 65_000 });
	const sub = async (agentId: string, model: string) => {
		const done = finish(`s-${agentId}`, "");
		await $.turn.complete({
			...done,
			agentId,
			durationMs: 65_000,
			usage: { ...done.usage, model },
		});
	};
	await sub("a8", "claude-haiku-5-5");
	await sub("a9", "claude-sonnet-5-6");
	// one that ended before anything answered: the model it was started on
	const ran = await $.agent.spawn(spawn("PR 리뷰", "reviewer"));
	const { usage: _, ...dead } = finish("s-dead", "", "aborted");
	await $.turn.complete({
		...dead,
		agentId: ran.agentId as string,
		durationMs: 7_000,
	});

	expect(await shows(/^model time {2}4 turns · /)).toBe(true);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await $.ui.mount({ plugin: "summary", surface, ...PANE });
		const bars = (await ui.findAll({ type: "Text", text: /^█$/ })).filter(
			(d) => d.children?.length === 1 && d.props.color !== undefined,
		);
		const names = await ui.findAll({
			type: "Text",
			text: /^(fable|opus|sonnet|haiku)$/,
		});
		const main = await ui.find({ type: "Text", text: /^1m0?5s opus/ });
		await ui.unmount();
		expect(bars.slice(0, 3).map((d) => d.props.color)).toEqual([
			C.peach,
			C.teal,
			C.blue,
		]);
		expect(names.map((d) => d.text)).toEqual(
			expect.arrayContaining(["haiku", "opus", "sonnet"]),
		);
		expect(main).toBeDefined();
	}
});

test("the bars give way to the models' names, no row wider than the pane", async ($, on) => {
	await setup($, on);
	for (const i of Array.from({ length: 70 }, (_, n) => n)) {
		for await (const _ of $.turn.step({
			turnId: `t${i}`,
			index: 0,
			model: "claude-sonnet-5-6",
			messageCount: 1,
		})) {
		}
		await $.turn.complete(finish(`t${i}`, ""));
	}
	for (const surface of ["terminal", "desktop"] as const) {
		for (const [bodyColumns, bars] of [
			[60, 58 - 2 - "sonnet".length],
			[140, 70],
		] as const) {
			const ui = await $.ui.mount({
				plugin: "summary",
				surface,
				...PANE,
				props: { ...PANE.props, bodyColumns },
			});
			const row = await ui.find({ type: "Text", text: /^█{20,}$/ });
			await ui.unmount();
			expect(row?.text).toHaveLength(bars);
		}
	}
});

test("skills and mcp stand side by side in a pane wide enough, one under the other in a narrow one", async ($, on) => {
	const { clock } = await setup($, on);
	for await (const _ of $.turn.step({
		turnId: "t0",
		index: 0,
		model: "claude-sonnet-5-6",
		messageCount: 1,
	})) {
	}
	const texts = async (surface: "terminal" | "desktop", columns: number) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface,
			...PANE,
			props: { ...PANE.props, bodyColumns: columns },
		});
		const root = (await ui.drawn()) as unknown as Drawn;
		await ui.unmount();
		const text = (n: Drawn | string): string =>
			typeof n === "string" ? n : (n.children ?? []).map(text).join("");
		const kids = (n: Drawn) =>
			(n.children ?? []).filter((c): c is Drawn => typeof c === "object");
		// the rows of the boxes that hold either title, box by box
		return kids(root)
			.filter((box) => /^(skills|mcp)/.test(text(box)))
			.map((box) =>
				/^skills.*mcp/s.test(text(box))
					? kids(box).map((half) => ({
							width: half.props?.width,
							rows: kids(half).map(text),
						}))
					: [{ width: columns - 2, rows: kids(box).map(text) }],
			);
	};
	// alone, skills has the pane's width
	expect((await texts("terminal", 140)).map((b) => b.length)).toEqual([1]);

	await $.prompt.submit({
		text: "/jira list",
		wait: false,
		origin: { kind: "composer" },
	});
	for await (const _ of $.turn.step({
		turnId: "t1",
		index: 0,
		model: "claude-sonnet-5-6",
		effort: "medium",
		messageCount: 1,
	})) {
	}
	await $.tool.call({
		tool: "mcp__docs__a_tool_with_a_name_longer_than_half_a_pane_has_cells_for",
	} as never);
	await clock.advance(5_000);
	for (const surface of ["terminal", "desktop"] as const) {
		for (const [columns, boxes] of [
			[60, [1, 1]],
			[71, [1, 1]],
			[72, [2]],
			[100, [2]],
		] as const) {
			const drawn = await texts(surface, columns);
			expect([columns, drawn.map((b) => b.length)]).toEqual([
				columns,
				[...boxes],
			]);
			const [skills, mcp] = drawn.flat();
			// what is cut is the tool's name, not the time after it
			expect(skills?.rows[1]).toMatch(/ jira sonnet-5-6 · medium \ds$/);
			expect(mcp?.rows[1]).toMatch(
				columns < 72
					? /^✓ docs ×1 a_tool_with\S* \ds$/
					: /^✓ docs ×1 a_tool_with.*… \ds$/,
			);
			for (const { width, rows } of drawn.flat()) {
				for (const row of rows) {
					expect(cells(row)).toBeLessThanOrEqual(Number(width));
				}
			}
			if (drawn.length === 1) {
				expect(Number(skills?.width) + 2 + Number(mcp?.width)).toBe(
					columns - 2,
				);
			}
		}
	}
});

test("the engine's agent rows hide only while the pane shows", async ($, on) => {
	const drawn: boolean[] = [];
	on("ui.render", { component: "AgentRow" }, ($$, e) => {
		drawn.push(e.props.isHidden);
		const { Text } = $$.ui.resolve(e);
		return <Text>row</Text>;
	});
	const { clock, hidden } = await setup($, on);
	const isRowHidden = async () => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			component: "AgentRow",
			requestId: "a1",
			props: {
				id: "a1",
				type: "reviewer",
				description: "PR 리뷰",
				status: "running",
				kind: "local_agent",
				taskStatus: "running",
				label: "PR 리뷰",
				startTime: 0,
				cwd: "/",
				tokenCount: 0,
				tokenSamples: [],
				hasRow: true,
				rowIds: ["a1"],
				isHidden: false,
			},
		});
		await ui.unmount();
		return drawn.at(-1);
	};
	const toggle = () => $.command.run({ command: "summary", args: "" } as never);

	expect(await isRowHidden()).toBe(false);
	await toggle();
	expect(await isRowHidden()).toBe(true);

	// behind another pane's tab
	hidden.add("summary");
	await clock.advance(5_000);
	expect(await isRowHidden()).toBe(false);
	hidden.delete("summary");
	await clock.advance(5_000);
	expect(await isRowHidden()).toBe(true);

	await toggle();
	expect(await isRowHidden()).toBe(false);
});
