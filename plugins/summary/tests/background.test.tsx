import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import {
	cells,
	lastLine,
	notifiedEnds,
	outputEnd,
	plainTree,
	uptime,
} from "../hooks/format";
import {
	HISTORY_MAX,
	HISTORY_ROWS,
	listed,
	pinnedRows,
} from "../hooks/history";
import { C, SPINNER } from "../hooks/theme";
import type { BackgroundTask, CommandRun } from "../types";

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

// where the engine keeps the output of the shell a background command left
const outputOf = (command: string) => `/tmp/tasks/bg-${command}.output`;

// a task as a stop reports it
const shell = (id: string, command: string, description = command) => ({
	id,
	type: "shell",
	status: "running",
	description,
	command,
});

// a value the host holds from before the mod loaded, at its version
type Stored = Record<string, { value: unknown; version: number }>;

// `session`: start the session, which sets the mod's timers going; without
// it the clock moves hours at no cost. `stored`: what an earlier version of
// the mod wrote, kept here as the host keeps it, so that a write lands on it.
const setup = async (
	$: Engine,
	on: On,
	session = false,
	stored: Stored = {},
) => {
	const clock = mock.clock(on, { now: 1_000_000 });
	const state: Record<string, unknown> = {};
	const writes: string[] = [];
	on("state.get", (_, e, next) => {
		const held = stored[e.key];
		return held === undefined ? next(e) : { value: held };
	});
	on("state.set", (_, e, next) => {
		const held = stored[e.key];
		if (
			held !== undefined &&
			e.ifVersion !== undefined &&
			e.ifVersion !== held.version
		) {
			return { value: { isSet: false as const, version: held.version } };
		}
		writes.push(e.key);
		state[e.key] = e.value;
		if (held === undefined) {
			return next(e);
		}
		stored[e.key] = { value: e.value, version: held.version + 1 };
		return { value: { isSet: true as const, version: held.version + 1 } };
	});
	on("session.start", (_, e) => ({ cwd: e.cwd }));
	on("command.register", (_, e) => ({ value: { command: e.name } }));
	on("command.list", () => ({ value: [] }));
	// no repository, no gh, no rtk
	on("process.run", () => ({ deny: "ENOENT" }));
	// a command run in the background leaves shell "bg-<command>", its output
	// in a file of its own
	on("tool.call", { tool: "Bash" }, (_, e) => ({
		result: {
			stdout: "",
			stderr: "",
			interrupted: false,
			...(e.run_in_background === true
				? {
						backgroundTaskId: `bg-${e.command}`,
						backgroundOutputPath: outputOf(e.command),
					}
				: {}),
		},
	}));
	// TaskStop stops the task, but for an id given an error here: the engine
	// then answers that error, as it does for a task it no longer holds
	const stopErrors: Record<string, string> = {};
	on(
		"tool.call",
		{ tool: "TaskStop" },
		(_, e) =>
			(stopErrors[e.task_id ?? ""] === undefined
				? { result: "stopped" }
				: {
						isError: true,
						result: null,
						text: `<tool_use_error>${stopErrors[e.task_id ?? ""]}</tool_use_error>`,
					}) as never,
	);
	// the prompts that reached the engine beneath the mod, as they arrived
	const prompts: { text: string; origin: unknown }[] = [];
	on("prompt.submit", (_, e) => {
		prompts.push({ text: e.text, origin: e.origin });
		return { text: e.text };
	});
	on("classic.Stop", () => ({}));
	on("agent.spawn", () => ({ model: "claude-sonnet-5-5", agentId: "a1" }));
	// open panes, and those of them behind another pane's tab
	const panes: string[] = [];
	const hidden = new Set<string>();
	on("ui.open", (_, e) => {
		hidden.delete(e.id);
		panes.push(e.id);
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
	// the engine beneath the wheel: the pane window moves to e.offset
	const moves: number[] = [];
	on("ui.scroll", (_, e) => {
		moves.push(e.offset);
		return {};
	});
	const redraws = { count: 0 };
	on("ui.invalidate", (_, e, next) => {
		redraws.count++;
		return next(e);
	});
	// the files on disk, and each range the mod read of them
	const files: Record<string, string> = {};
	const reads: [string, number | undefined, number | undefined][] = [];
	on("fs.stat", (_, e) => {
		const text = files[e.path];
		return text === undefined
			? { deny: "ENOENT" }
			: {
					value: {
						kind: "file" as const,
						size: text.length,
						mtimeMs: 0,
						isLink: false,
					},
				};
	});
	on("fs.read", (_, e) => {
		const text = files[e.path];
		if (text === undefined) {
			return { deny: "ENOENT" };
		}
		reads.push([e.path, e.offset, e.length]);
		const from = e.offset ?? 0;
		return { value: text.slice(from, from + (e.length ?? text.length)) };
	});
	if (session) {
		// not interactive, so the pane starts closed
		await $.session.start({ cwd: "/", surface: null, isInteractive: false });
	}

	const bash = (command: string, extra: object = {}) =>
		$.tool.call({ tool: "Bash", command, ...extra } as never);
	// a command left running in the background, with what the call said of it
	const launch = (command: string, description?: string) =>
		bash(command, {
			run_in_background: true,
			...(description === undefined ? {} : { description }),
		});
	const stop = (background_tasks: object[]) =>
		$.classic.Stop({ stop_hook_active: false, background_tasks } as never);
	const pane = (surface: "terminal" | "desktop", bodyColumns = 100) =>
		$.ui.mount({
			plugin: "summary",
			surface,
			...PANE,
			props: { ...PANE.props, bodyColumns },
		});
	// /summary: opens the pane, then closes it
	const toggle = () => $.command.run({ command: "summary", args: "" } as never);
	// the main session's notice that background tasks are over, one block a
	// task, as the engine words it
	const notify = (...ends: [id: string, status?: string][]) =>
		$.prompt.submit({
			text: ends
				.map(([id, status]) =>
					[
						"<task-notification>",
						`<task-id>${id}</task-id>`,
						"<tool-use-id>toolu_01</tool-use-id>",
						`<output-file>/tmp/tasks/${id}.output</output-file>`,
						...(status === undefined ? [] : [`<status>${status}</status>`]),
						`<summary>Background command "${id}" ${status ?? "said"}</summary>`,
						"</task-notification>",
					].join("\n"),
				)
				.join("\n"),
			wait: false,
			origin: { kind: "task-notification" },
		});

	return {
		clock,
		writes,
		hidden,
		moves,
		redraws,
		files,
		reads,
		bash,
		launch,
		stop,
		pane,
		toggle,
		notify,
		prompts,
		stopErrors,
		tasks: () => (state.tasks ?? []) as BackgroundTask[],
		commands: () => (state.commands ?? []) as CommandRun[],
		historyAt: () => (state.historyAt ?? 0) as number,
	};
};

type Drawn = {
	type: string;
	props?: Record<string, unknown>;
	children?: (Drawn | string)[];
};

const textOf = (n: Drawn | string): string =>
	typeof n === "string" ? n : (n.children ?? []).map(textOf).join("");

// a section in the tree: the column whose text starts with `title`
const boxOf = (n: Drawn | string, title: string): Drawn | undefined =>
	typeof n === "string"
		? undefined
		: n.props?.flexDirection === "column" && textOf(n).startsWith(title)
			? n
			: (n.children ?? []).reduce<Drawn | undefined>(
					(found, c) => found ?? boxOf(c, title),
					undefined,
				);

type Pane = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["pane"]>>;

const SPIN = `[${SPINNER}]`;

// a drawn line with its spinner on the first frame, whatever the clock reads
const still = (line: string) => line.replace(new RegExp(`^${SPIN}`), "⠋");

// the line for the background work the box does not show
const MORE = /^\+\d+ more bg$/;

// The commands box as drawn. Under its title: the background work that runs
// (each task's row, then its output line when it has one), the line for the
// tasks it does not show, and the list's rows.
const drawnBox = async (ui: Pane) => {
	const box = boxOf((await ui.drawn()) as unknown as Drawn, "commands");
	const under = (box?.children ?? []).slice(1) as Drawn[];
	const lines = under
		.filter((n) => n.type !== "Box")
		.map((n) => still(textOf(n)));
	return {
		box,
		// what each line under the title is, top to bottom
		order: under.map((n) =>
			n.type === "Box" ? "bg" : MORE.test(textOf(n)) ? "more" : "row",
		),
		tasks: under
			.filter((n) => n.type === "Box")
			.map((task) => (task.children ?? []).map((row) => still(textOf(row)))),
		more: lines.find((line) => MORE.test(line)),
		rows: lines.filter((line) => !MORE.test(line)),
	};
};

// the header's mark for background work: of the Texts that hold it, the one
// that colors it
const markOf = async (ui: Pane) => {
	const mark = (
		await ui.findAll({ type: "Text", text: new RegExp(`^${SPIN} \\d+ bg`) })
	).at(-1);
	return mark === undefined
		? undefined
		: { text: still(mark.text), color: mark.props.color };
};

// the spinner frames on the pane: the header's, and one for each row of
// background work and each command at work in the commands box
const spinners = (ui: Pane) =>
	ui.findAll({ type: "Text", text: new RegExp(`^${SPIN}$`) });

test("a shell left in the background shows in the header while Claude is idle", async ($, on) => {
	const { clock, launch, pane } = await setup($, on);
	const header = async (surface: "terminal" | "desktop") => {
		const ui = await pane(surface);
		const mark = await markOf(ui);
		// no main turn runs
		expect(await ui.find({ text: /working/ })).toBeUndefined();
		await ui.unmount();
		return [mark?.text, mark?.color];
	};
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await header(surface)).toEqual([undefined, undefined]);
	}

	await launch("python bench.py", "Run the benchmark");
	for (const surface of ["terminal", "desktop"] as const) {
		// a spinner where a mark of the other kinds has its icon, then the count
		// and the time in yellow
		expect(await header(surface)).toEqual(["⠋ 1 bg 0s", C.yellow]);
		const ui = await pane(surface);
		// the header's and its row's in commands, the one row the shell has: one
		// frame, in the color of a command at work
		expect((await spinners(ui)).map((t) => [t.text, t.props.color])).toEqual([
			["⠋", C.peach],
			["⠋", C.peach],
		]);
		await ui.unmount();
	}

	await clock.advance(12 * 60_000);
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await header(surface)).toEqual(["⠋ 1 bg 12m", C.yellow]);
	}

	// the count of all, the time of the one that has run longest
	await launch("bun test --watch");
	await clock.advance(60 * 60_000);
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await header(surface)).toEqual(["⠋ 2 bg 1h12m", C.yellow]);
	}
});

test("background work that runs draws in the commands box, above the list: what each is for, else its command, bg and how long", async ($, on) => {
	const { bash, clock, launch, pane } = await setup($, on);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		const { tasks, rows } = await drawnBox(ui);
		expect(tasks).toEqual([]);
		expect(rows).toEqual(["no command yet"]);
		await ui.unmount();
	}

	await bash("echo before");
	await launch("python bench.py --all", "Run the benchmark");
	await clock.advance(5 * 60_000);
	// no description, and one that only repeats the command
	await launch("bun test --watch");
	await launch("npm run dev", "npm run dev");
	await bash("echo after");
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		const { box, order, tasks, more, rows } = await drawnBox(ui);
		// no box of its own: the commands box as it was, its title ruled in its
		// color and counting the list's commands
		expect(await ui.find({ text: /^background/ })).toBeUndefined();
		const [titleRow] = (box?.children ?? []) as Drawn[];
		const rule = (titleRow?.children ?? []).find(
			(n): n is Drawn => typeof n !== "string" && /^─+$/.test(textOf(n)),
		);
		expect(rule?.props?.color).toBe(C.teal);
		expect(
			await ui.find({ type: "Text", text: /^commands {2}1-2\/2$/ }),
		).toBeDefined();
		expect(order).toEqual(["bg", "bg", "bg", "row", "row"]);
		expect(tasks).toEqual([
			["⠋ Run the benchmark  bg 5m"],
			["⠋ bun test --watch  bg 0s"],
			["⠋ npm run dev  bg 0s"],
		]);
		expect(more).toBeUndefined();
		expect(rows).toEqual(["✓ echo after  0s", "✓ echo before  0s"]);
		// bg in the header's color for background work
		expect(
			(await ui.findAll({ type: "Text", text: /^ {2}bg$/ })).map(
				(t) => t.props.color,
			),
		).toEqual([C.yellow, C.yellow, C.yellow]);
		await ui.unmount();
	}
});

test("a long description is cut by cells, bg and the time kept", async ($, on) => {
	const { launch, pane } = await setup($, on);
	await launch("python bench.py", `벤치마크 ${"실행 ".repeat(40)}`);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface, 60);
		const [[row = ""] = []] = (await drawnBox(ui)).tasks;
		await ui.unmount();
		expect(row).toMatch(/^⠋ 벤치마크 (실행 )+(실행?)?… {2}bg 0s$/);
		// inside the section's padding
		expect(cells(row)).toBeLessThanOrEqual(60 - 2);
		expect(cells(row)).toBeGreaterThanOrEqual(60 - 2 - 1);
	}
});

test("a subagent's background shell carries its label, over a stop too", async ($, on) => {
	const { bash, pane, stop } = await setup($, on);
	await $.agent.spawn({
		tool_use_id: "tu-spawn",
		prompt: "do it",
		description: "check",
		subagentType: "general-purpose",
		name: "리뷰어",
		provider: { plugin: "engine", tier: "core" },
		parentModel: "claude-opus-5-5",
		background: true,
		fork: false,
	});
	// the engine's own call site carries agentId; the kit's $.tool.call types leave it out
	await bash("bun run dev", { run_in_background: true, agentId: "a1" });
	await bash("bun test --watch", { run_in_background: true });
	const rows = [
		["⠋ bun run dev @리뷰어  bg 0s"],
		["⠋ bun test --watch  bg 0s"],
	];
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await drawnBox(ui)).tasks).toEqual(rows);
		await ui.unmount();
	}

	await stop([
		shell("bg-bun run dev", "bun run dev"),
		shell("bg-bun test --watch", "bun test --watch"),
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await drawnBox(ui)).tasks).toEqual(rows);
		await ui.unmount();
	}
});

test("commands past the ten the history keeps leave the background work where it is, above the list's five rows", async ($, on) => {
	const { bash, commands, launch, pane } = await setup($, on);
	await launch("python bench.py", "Run the benchmark");
	expect(commands()).toMatchObject([{ result: "bg" }]);
	for (let i = 0; i < HISTORY_MAX + 2; i++) {
		await bash(`echo ${i}`);
	}
	// the history holds no command of the shell any more
	expect(commands()).toHaveLength(HISTORY_MAX);
	expect(commands().some((c) => c.result === "bg")).toBe(false);

	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		const title = (text: RegExp) => ui.find({ type: "Text", text });
		expect((await markOf(ui))?.text).toBe("⠋ 1 bg 0s");
		const top = await drawnBox(ui);
		expect(top.tasks).toEqual([["⠋ Run the benchmark  bg 0s"]]);
		// the list has all its rows under it
		expect(top.rows).toHaveLength(HISTORY_ROWS);
		expect(top.rows[0]).toBe(`✓ echo ${HISTORY_MAX + 1}  0s`);
		expect(await title(/^commands {2}1-5\/10$/)).toBeDefined();

		// ▼ moves the list alone
		await ui.press({ key: "history-down" });
		const moved = await drawnBox(ui);
		expect(moved.order).toEqual(["bg", "row", "row", "row", "row", "row"]);
		expect(moved.tasks).toEqual([["⠋ Run the benchmark  bg 0s"]]);
		expect(moved.rows[0]).toBe(`✓ echo ${HISTORY_MAX}  0s`);
		expect(await title(/^commands {2}2-6\/10$/)).toBeDefined();
		await ui.press({ key: "history-up" });
		await ui.unmount();
	}
});

test("a list scrolled to its end moves at the first ▲ after a command's shell took its row above", async ($, on) => {
	const { bash, historyAt, launch, pane } = await setup($, on);
	for (let i = 0; i < HISTORY_ROWS + 1; i++) {
		await bash(`echo ${i}`);
	}
	const ui = await pane("terminal");
	await ui.press({ key: "history-down" });
	expect(historyAt()).toBe(1);
	// scrolled, the list keeps its rows under the new command, which then
	// leaves it for the row above
	await launch("npm run dev");
	expect(historyAt()).toBe(2);
	const title = (text: RegExp) => ui.find({ type: "Text", text });
	expect(await title(/^commands {2}2-6\/6$/)).toBeDefined();
	await ui.press({ key: "history-up" });
	expect(await title(/^commands {2}1-5\/6$/)).toBeDefined();
	expect((await drawnBox(ui)).rows[0]).toBe(`✓ echo ${HISTORY_ROWS}  0s`);
	await ui.unmount();
});

test("a task not running, stopped, or gone from the tasks a stop reports leaves the header and its row above the list", async ($, on) => {
	const { launch, pane, stop } = await setup($, on);
	for (const command of ["serve a", "serve b", "serve c"]) {
		await launch(command);
	}
	const shown = async (surface: "terminal" | "desktop") => {
		const ui = await pane(surface);
		const mark = (await markOf(ui))?.text;
		const { tasks, rows } = await drawnBox(ui);
		await ui.unmount();
		return [mark, tasks.flat(), rows];
	};
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 3 bg 0s",
			["⠋ serve a  bg 0s", "⠋ serve b  bg 0s", "⠋ serve c  bg 0s"],
			// while its shell runs a command has no row in the list
			[],
		]);
	}

	await stop([
		shell("bg-serve a", "serve a"),
		{ ...shell("bg-serve b", "serve b"), status: "completed" },
		shell("bg-serve c", "serve c"),
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 2 bg 0s",
			["⠋ serve a  bg 0s", "⠋ serve c  bg 0s"],
			["○ serve b  bg"],
		]);
	}

	await $.tool.call({ tool: "TaskStop", task_id: "bg-serve c" });
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 1 bg 0s",
			["⠋ serve a  bg 0s"],
			["○ serve c  bg", "○ serve b  bg"],
		]);
	}

	await stop([]);
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			undefined,
			[],
			["○ serve c  bg", "○ serve b  bg", "○ serve a  bg"],
		]);
	}
});

test("a stop keeps what the Bash call told of a task, and times one it meets first from then", async ($, on) => {
	const { clock, launch, pane, stop, tasks, writes } = await setup($, on);
	await launch("python bench.py --all", "Run the benchmark");
	await clock.advance(5 * 60_000);
	const reported = [
		// the engine's own words for the shell the Bash call began
		shell("bg-python bench.py --all", "python bench.py --all"),
		{
			id: "m1",
			type: "monitor",
			status: "running",
			description: "deploy events",
			server: "slack",
			tool: "watch",
		},
		shell("s9", "bun run docs", "Serve the docs"),
		// a subagent has no row here
		{
			id: "a1",
			type: "subagent",
			status: "running",
			description: "PR check",
			agent_type: "reviewer",
		},
	];
	await stop(reported);
	expect(tasks()).toEqual([
		{
			id: "bg-python bench.py --all",
			type: "shell",
			status: "running",
			label: "python bench.py --all",
			description: "Run the benchmark",
			startedAt: 1_000_000,
			output: outputOf("python bench.py --all"),
		},
		{
			id: "m1",
			type: "monitor",
			status: "running",
			label: "slack watch",
			description: "deploy events",
			startedAt: 1_300_000,
		},
		{
			id: "s9",
			type: "shell",
			status: "running",
			label: "bun run docs",
			description: "Serve the docs",
			startedAt: 1_300_000,
		},
	]);

	await clock.advance(3 * 60_000);
	// the same tasks again change nothing
	const before = writes.filter((key) => key === "tasks").length;
	await stop(reported);
	expect(writes.filter((key) => key === "tasks")).toHaveLength(before);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await markOf(ui))?.text).toBe("⠋ 3 bg 8m");
		expect((await drawnBox(ui)).tasks).toEqual([
			["⠋ Run the benchmark  bg 8m"],
			["⠋ deploy events  bg 3m"],
			["⠋ Serve the docs  bg 3m"],
		]);
		expect(await ui.find({ text: /PR check/ })).toBeUndefined();
		await ui.unmount();
	}
});

test("with no command in the history the box still draws the work a stop reports, whatever its kind", async ($, on) => {
	const { commands, pane, stop } = await setup($, on);
	await stop([
		shell("s1", "bun run docs", "Serve the docs"),
		{
			id: "m1",
			type: "monitor",
			status: "running",
			description: "deploy events",
			server: "slack",
			tool: "watch",
		},
		{
			id: "w1",
			type: "workflow",
			status: "running",
			description: "nightly eval",
			name: "eval",
		},
	]);
	expect(commands()).toEqual([]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		const { box, order, tasks, rows } = await drawnBox(ui);
		expect(box).toBeDefined();
		expect(order).toEqual(["bg", "bg", "bg"]);
		expect(tasks).toEqual([
			["⠋ Serve the docs  bg 0s"],
			["⠋ deploy events  bg 0s"],
			["⠋ nightly eval  bg 0s"],
		]);
		// no command, and no line saying so: the title has no count
		expect(rows).toEqual([]);
		expect(
			await ui.find({ type: "Text", text: /^commands {2}\d/ }),
		).toBeUndefined();
		await ui.unmount();
	}
});

test("the box shows three tasks and counts the rest in one line, with nothing to scroll them by", async ($, on) => {
	const { launch, pane } = await setup($, on);
	for (const id of ["a", "b", "c", "d", "e"]) {
		await launch(`serve ${id}`);
	}
	const shown = async (surface: "terminal" | "desktop") => {
		const ui = await pane(surface);
		const mark = (await markOf(ui))?.text;
		const { order, tasks, more } = await drawnBox(ui);
		const dim = (await ui.find({ type: "Text", text: MORE }))?.props.color;
		for (const key of ["tasks-up", "tasks-down"]) {
			expect(await ui.find({ key })).toBeUndefined();
		}
		await ui.unmount();
		return [mark, tasks.flat(), more, dim, order.filter((o) => o !== "row")];
	};
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 5 bg 0s",
			["⠋ serve a  bg 0s", "⠋ serve b  bg 0s", "⠋ serve c  bg 0s"],
			"+2 more bg",
			C.overlay,
			["bg", "bg", "bg", "more"],
		]);
	}

	// one that ends makes room for the next
	await $.tool.call({ tool: "TaskStop", task_id: "bg-serve a" });
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 4 bg 0s",
			["⠋ serve b  bg 0s", "⠋ serve c  bg 0s", "⠋ serve d  bg 0s"],
			"+1 more bg",
			C.overlay,
			["bg", "bg", "bg", "more"],
		]);
	}

	await $.tool.call({ tool: "TaskStop", task_id: "bg-serve b" });
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await shown(surface)).toEqual([
			"⠋ 3 bg 0s",
			["⠋ serve c  bg 0s", "⠋ serve d  bg 0s", "⠋ serve e  bg 0s"],
			undefined,
			undefined,
			["bg", "bg", "bg"],
		]);
	}
});

test("values stored while background work had a box of its own: tasks with no time, a scroll offset nothing reads", async ($, on) => {
	// what the code before this edit wrote stays through the reload
	const stored: Stored = {
		tasks: {
			value: ["a", "b", "c", "d"].map((id) => ({
				id,
				type: "shell",
				status: "running",
				label: `serve ${id}`,
			})),
			version: 1,
		},
		// the box scrolled down by one
		scrollAt: { value: { crons: 0, mcp: 0, tasks: 1 }, version: 1 },
	};
	const { pane, writes } = await setup($, on, false, stored);
	const drawn = async (surface: "terminal" | "desktop") => {
		const ui = await pane(surface);
		const mark = (await markOf(ui))?.text;
		const { tasks, more } = await drawnBox(ui);
		await ui.unmount();
		return [mark, tasks, more];
	};
	// from the first task, whatever the old box was scrolled to
	const old = [
		"⠋ 4 bg",
		[["⠋ serve a  bg"], ["⠋ serve b  bg"], ["⠋ serve c  bg"]],
		"+1 more bg",
	];
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await drawn(surface)).toEqual(old);
	}

	// a stop that still lists them cannot tell when they began either
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: ["a", "b", "c", "d"].map((id) =>
			shell(id, `serve ${id}`),
		),
		session_crons: ["1", "2", "3", "4"].map((id) => ({
			id,
			schedule: `0 ${id} * * *`,
			recurring: true,
			prompt: `/job ${id}`,
		})),
	} as never);
	expect(writes).not.toContain("tasks");
	for (const surface of ["terminal", "desktop"] as const) {
		expect(await drawn(surface)).toEqual(old);
	}

	// the boxes that still scroll write over the old value, its field left out
	const ui = await pane("terminal");
	await ui.press({ key: "crons-down" });
	await ui.unmount();
	expect(writes).toContain("scrollAt");
	expect(stored.scrollAt?.value).toEqual({ crons: 1, mcp: 0 });
	const after = await pane("terminal");
	expect(
		await after.find({ type: "Text", text: /^scheduled {2}2-4\/4$/ }),
	).toBeDefined();
	await after.unmount();
});

test("background work has no box of its own: scheduled, recents, commands and git in their order", async ($, on) => {
	const { pane } = await setup($, on);
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [shell("b1", "bun test --watch")],
		session_crons: [
			{ id: "c1", schedule: "0 9 * * *", recurring: true, prompt: "/standup" },
		],
	});
	for (const surface of ["terminal", "desktop"] as const) {
		for (const bodyColumns of [60, 140]) {
			const ui = await pane(surface, bodyColumns);
			const titles = (
				await ui.findAll({
					type: "Text",
					text: /^(background|scheduled|recents|commands|git)$/,
				})
			)
				.filter((t) => t.props.bold === true)
				.map((t) => t.text);
			expect((await drawnBox(ui)).tasks).toEqual([
				["⠋ bun test --watch  bg 0s"],
			]);
			await ui.unmount();
			expect(titles).toEqual(["scheduled", "recents", "commands", "git"]);
		}
	}
});

test("with no background work an idle pane redraws every ten seconds and writes no state", async ($, on) => {
	const { clock, redraws, toggle, writes } = await setup($, on, true);
	await toggle();
	await clock.settle();

	redraws.count = 0;
	const before = writes.length;
	await clock.advance(60_000);
	expect(redraws.count).toBeGreaterThanOrEqual(5);
	expect(redraws.count).toBeLessThanOrEqual(7);
	expect(writes.slice(before)).toEqual([]);
});

test("background work keeps its spinner turning while Claude is idle: five redraws a second, no state written", async ($, on) => {
	const { clock, launch, pane, redraws, toggle, writes } = await setup(
		$,
		on,
		true,
	);
	await toggle();
	await launch("python bench.py", "Run the benchmark");
	await clock.settle();
	const before = writes.length;

	for (const surface of ["terminal", "desktop"] as const) {
		// one drawing, left mounted: the mod's own redraws move its spinner on
		const ui = await pane(surface);
		const frame = async () => {
			const all = (await spinners(ui)).map((t) => t.text);
			// the header's and the row's turn together
			expect(all).toHaveLength(2);
			const [...frames] = new Set(all);
			expect(frames).toHaveLength(1);
			return frames[0] ?? "";
		};
		const seen = [await frame()];
		redraws.count = 0;
		for (let i = 0; i < 5; i++) {
			await clock.advance(200);
			seen.push(await frame());
		}
		expect(await ui.find({ text: /working/ })).toBeUndefined();
		await ui.unmount();
		expect(redraws.count).toBe(5);
		// every other frame of the spinner, in its order, once around
		const from = SPINNER.indexOf(seen[0] ?? "");
		expect(from).toBeGreaterThanOrEqual(0);
		expect(seen).toEqual(
			[0, 2, 4, 6, 8, 10].map((n) => SPINNER[(from + n) % SPINNER.length]),
		);
	}
	expect(writes.slice(before)).toEqual([]);

	// the time goes on too
	await clock.advance(58_000);
	expect(writes.slice(before)).toEqual([]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await markOf(ui))?.text).toBe("⠋ 1 bg 1m");
		expect((await drawnBox(ui)).tasks).toEqual([
			["⠋ Run the benchmark  bg 1m"],
		]);
		await ui.unmount();
	}
});

test("no spinner redraws with no background work, with the pane behind another tab or closed, or once the work ends", async ($, on) => {
	const { clock, hidden, launch, redraws, stop, toggle, writes } = await setup(
		$,
		on,
		true,
	);
	// how often the pane was redrawn in a second, and the state written then
	const second = async () => {
		redraws.count = 0;
		const before = writes.length;
		await clock.advance(1_000);
		return [redraws.count, writes.slice(before)];
	};
	await toggle();
	await clock.settle();
	expect(await second()).toEqual([0, []]);

	await launch("python bench.py", "Run the benchmark");
	expect(await second()).toEqual([5, []]);

	// behind another pane's tab: the next tick sees it, then nothing is drawn
	hidden.add("summary");
	await clock.advance(100);
	expect(await second()).toEqual([0, []]);
	hidden.delete("summary");
	await clock.advance(100);
	expect(await second()).toEqual([5, []]);

	// closed
	await toggle();
	expect(await second()).toEqual([0, []]);
	await toggle();
	expect(await second()).toEqual([5, []]);

	await stop([]);
	expect(await second()).toEqual([0, []]);
});

test("under a task's row the box shows the last line it wrote, read every ten seconds while the pane shows", async ($, on) => {
	const { clock, files, launch, pane, reads, toggle, writes } = await setup(
		$,
		on,
		true,
	);
	const path = outputOf("python bench.py");
	const log = "loading models\n\u001b[32m[1/8]\u001b[0m qwen 41.2 tok/s\n";
	await launch("python bench.py", "Run the benchmark");
	files[path] = log;
	// closed, the pane reads no file
	await clock.advance(10_000);
	expect(reads).toEqual([]);

	await toggle();
	await clock.advance(10_000);
	expect(reads).toEqual([[path, 0, log.length]]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await drawnBox(ui)).tasks).toEqual([
			["⠋ Run the benchmark  bg 20s", "[1/8] qwen 41.2 tok/s"],
		]);
		// dim under the row, as recents draws an item's time
		expect(
			(await ui.find({ type: "Text", text: /^\[1\/8\] qwen/ }))?.props.color,
		).toBe(C.overlay);
		await ui.unmount();
	}

	// the same line again writes nothing
	const before = writes.length;
	await clock.advance(10_000);
	expect(reads).toHaveLength(2);
	expect(writes.slice(before)).toEqual([]);

	files[path] = `${log}[2/8] llama 38.0 tok/s\n`;
	await clock.advance(10_000);
	const next = [["⠋ Run the benchmark  bg 40s", "[2/8] llama 38.0 tok/s"]];
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await drawnBox(ui)).tasks).toEqual(next);
		await ui.unmount();
	}

	// a file that cannot be read keeps the line read before
	delete files[path];
	await clock.advance(10_000);
	const ui = await pane("terminal");
	expect((await drawnBox(ui)).tasks).toEqual([
		["⠋ Run the benchmark  bg 50s", "[2/8] llama 38.0 tok/s"],
	]);
	await ui.unmount();
});

test("only the end of a long output is read; an empty or missing one draws no line", async ($, on) => {
	const { clock, files, launch, pane, reads, toggle } = await setup(
		$,
		on,
		true,
	);
	await toggle();
	await launch("long", "A long log");
	await launch("empty", "Nothing yet");
	await launch("blank", "Blank lines only");
	await launch("missing", "No file");
	const long = `${"x".repeat(5_000)}\nstep 3/8\n`;
	files[outputOf("long")] = long;
	files[outputOf("empty")] = "";
	files[outputOf("blank")] = "\n\r\n  \n";
	await clock.advance(10_000);

	expect(reads).toContainEqual([outputOf("long"), long.length - 2048, 2048]);
	// nothing is asked of an empty file
	expect(reads.map(([path]) => path)).not.toContain(outputOf("empty"));
	const ui = await pane("terminal");
	const { tasks, more } = await drawnBox(ui);
	expect(tasks).toEqual([
		["⠋ A long log  bg 10s", "step 3/8"],
		["⠋ Nothing yet  bg 10s"],
		["⠋ Blank lines only  bg 10s"],
	]);
	expect(more).toBe("+1 more bg");
	await ui.unmount();
});

// what the commands box shows of background work: the header's mark, each
// task's lines, the list's rows and how many spinners turn
const workOf = async (ui: Pane) => {
	const { tasks, more, rows } = await drawnBox(ui);
	return {
		mark: (await markOf(ui))?.text,
		tasks,
		...(more === undefined ? {} : { more }),
		rows,
		spinners: (await spinners(ui)).length,
	};
};

test("a task whose output the engine closed leaves the running work within ten seconds while Claude is idle, with no stop hook, its last line kept", async ($, on) => {
	const { bash, clock, files, launch, pane, reads, redraws, toggle, tasks } =
		await setup($, on, true);
	await toggle();
	const runs = {
		ok: "python ok.py",
		bad: "python bad.py",
		stop: "python stop.py",
		quiet: "python quiet.py",
	};
	for (const command of Object.values(runs)) {
		await launch(command);
	}
	await bash("echo after");
	files[outputOf(runs.ok)] = "step 7/8\n";
	files[outputOf(runs.bad)] = "loading\n";
	files[outputOf(runs.stop)] = "10%\r";
	files[outputOf(runs.quiet)] = "";
	await clock.advance(10_000);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect(await workOf(ui)).toEqual({
			mark: "⠋ 4 bg 10s",
			tasks: [
				["⠋ python ok.py  bg 10s", "step 7/8"],
				["⠋ python bad.py  bg 10s", "loading"],
				["⠋ python stop.py  bg 10s", "10%"],
			],
			more: "+1 more bg",
			rows: ["✓ echo after  0s"],
			// the header's and each shown task's
			spinners: 4,
		});
		await ui.unmount();
	}

	// each process is over: the engine appends its closing line after a blank
	// line, exit code 0, another code, or killed, and nothing else happens
	files[outputOf(runs.ok)] = "step 7/8\nstep 8/8\n\n[exited with code 0]\n";
	files[outputOf(runs.bad)] =
		"loading\nValueError: no model\n\n[exited with code 1]\n";
	files[outputOf(runs.stop)] = "10%\r50%\r\n\n[killed]\n";
	files[outputOf(runs.quiet)] = "\n[exited with code 0]\n";
	await clock.advance(10_000);
	expect(
		tasks().map(({ id, status, last }) => [id, status, last ?? null]),
	).toEqual([
		[`bg-${runs.ok}`, "completed", "step 8/8"],
		[`bg-${runs.bad}`, "failed", "ValueError: no model"],
		[`bg-${runs.stop}`, "killed", "50%"],
		[`bg-${runs.quiet}`, "completed", null],
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		// no spinner turns, and each command is back in the list
		expect(await workOf(ui)).toEqual({
			mark: undefined,
			tasks: [],
			rows: [
				"✓ echo after  0s",
				"○ python quiet.py  bg",
				"○ python stop.py  bg",
				"○ python bad.py  bg",
				"○ python ok.py  bg",
			],
			spinners: 0,
		});
		await ui.unmount();
	}

	// work that is over is read no more, and the pane slows to its idle pace
	const read = reads.length;
	redraws.count = 0;
	await clock.advance(10_000);
	expect(reads).toHaveLength(read);
	expect(redraws.count).toBeLessThanOrEqual(2);
});

test("a task notification ends the tasks it names as over, and the prompt goes on unchanged", async ($, on) => {
	const { launch, notify, pane, prompts, tasks } = await setup($, on);
	for (const command of ["python a.py", "python b.py", "serve c", "serve d"]) {
		await launch(command);
	}
	const running = () =>
		tasks()
			.filter((b) => b.status === "running")
			.map((b) => b.id);

	// the same words typed by the person end nothing
	await $.prompt.submit({
		text: "<task-notification>\n<task-id>bg-serve d</task-id>\n<status>completed</status>\n</task-notification>",
		wait: false,
		origin: { kind: "composer" },
	});
	expect(running()).toHaveLength(4);

	// several in one text; one for a task the mod never saw, one whose status
	// is no end and one with none change nothing
	const ran = await notify(
		["bg-python a.py", "completed"],
		["bg-python b.py", "failed"],
		["bg-gone", "killed"],
		["bg-serve c", "running"],
		["bg-serve d"],
	);
	expect(tasks().map(({ id, status }) => [id, status])).toEqual([
		["bg-python a.py", "completed"],
		["bg-python b.py", "failed"],
		["bg-serve c", "running"],
		["bg-serve d", "running"],
	]);
	// what the engine got is the text as it came, from where it came
	const last = prompts.at(-1);
	expect(ran.text).toBe(last?.text);
	expect(last?.text).toMatch(/^<task-notification>\n<task-id>bg-python a\.py/);
	expect(last?.origin).toEqual({ kind: "task-notification" });
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect(await workOf(ui)).toEqual({
			mark: "⠋ 2 bg 0s",
			tasks: [["⠋ serve c  bg 0s"], ["⠋ serve d  bg 0s"]],
			rows: ["○ python b.py  bg", "○ python a.py  bg"],
			spinners: 3,
		});
		await ui.unmount();
	}

	await notify(["bg-serve d", "killed"], ["bg-serve c", "completed"]);
	expect(running()).toEqual([]);
});

test("TaskStop that finds no such task drops it, as the engine no longer holds it; another error leaves it", async ($, on) => {
	const { launch, pane, stopErrors, tasks } = await setup($, on);
	for (const command of ["watcher", "server", "builder"]) {
		await launch(command);
	}
	// the engine's words for a task that was over before the stop
	stopErrors["bg-watcher"] =
		"No task found with ID: bg-watcher. Running teammates: bench, page";
	stopErrors["bg-server"] = "Task bg-server could not be stopped: EPERM";
	// an id the start of another's
	stopErrors["bg-build"] =
		"No task found with ID: bg-build. Running teammates: bench";

	const ran = await $.tool.call({ tool: "TaskStop", task_id: "bg-watcher" });
	// the model still reads the error
	expect(ran).toMatchObject({ isError: true });
	expect(tasks().map((b) => b.id)).toEqual(["bg-server", "bg-builder"]);

	await $.tool.call({ tool: "TaskStop", task_id: "bg-server" });
	await $.tool.call({ tool: "TaskStop", task_id: "bg-build" });
	expect(tasks().map((b) => [b.id, b.status])).toEqual([
		["bg-server", "running"],
		["bg-builder", "running"],
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect(await workOf(ui)).toEqual({
			mark: "⠋ 2 bg 0s",
			tasks: [["⠋ server  bg 0s"], ["⠋ builder  bg 0s"]],
			rows: ["○ watcher  bg"],
			spinners: 3,
		});
		await ui.unmount();
	}
});

test("a stop after the output said a task is over keeps it over, unless the engine lists it running", async ($, on) => {
	const { clock, files, launch, pane, stop, tasks, toggle } = await setup(
		$,
		on,
		true,
	);
	await toggle();
	await launch("python ok.py");
	await launch("serve");
	files[outputOf("python ok.py")] = "done\n\n[exited with code 0]\n";
	await clock.advance(10_000);
	const of = () =>
		tasks().map(({ id, status, last }) => [id, status, last ?? null]);
	expect(of()).toEqual([
		["bg-python ok.py", "completed", "done"],
		["bg-serve", "running", null],
	]);

	// the engine's own list agrees: nothing comes back
	await stop([
		{ ...shell("bg-python ok.py", "python ok.py"), status: "completed" },
		shell("bg-serve", "serve"),
	]);
	expect(of()).toEqual([
		["bg-python ok.py", "completed", "done"],
		["bg-serve", "running", null],
	]);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect(await workOf(ui)).toEqual({
			mark: "⠋ 1 bg 10s",
			tasks: [["⠋ serve  bg 10s"]],
			rows: ["○ python ok.py  bg"],
			spinners: 2,
		});
		await ui.unmount();
	}

	// the engine's word wins over the mod's
	await stop([
		shell("bg-python ok.py", "python ok.py"),
		shell("bg-serve", "serve"),
	]);
	expect(tasks().map((b) => b.status)).toEqual(["running", "running"]);
	await stop([]);
	expect(tasks()).toEqual([]);
});

test("after a reload, a task the state still holds as running is found over within ten seconds from its output", async ($, on) => {
	const output = "/tmp/tasks/bc7zss8ht.output";
	const serving = "/tmp/tasks/b1serve00.output";
	// what the mod stored before the reload: a task long over, still running,
	// and the command whose shell it was
	const stored: Stored = {
		tasks: {
			value: [
				{
					id: "bc7zss8ht",
					type: "shell",
					status: "running",
					label: "python flux3.py",
					startedAt: 400_000,
					output,
					last: "flux3 step 4/4",
				},
				{
					id: "b1serve00",
					type: "shell",
					status: "running",
					label: "bun run dev",
					startedAt: 900_000,
					output: serving,
				},
			],
			version: 3,
		},
		// the pane opened on its own at the first start
		autoOpened: { value: true, version: 1 },
		commands: {
			value: [
				{
					id: "tu-2",
					command: "bun run dev",
					startedAt: 900_000,
					endedAt: 900_000,
					result: "bg",
					shell: "b1serve00",
				},
				{
					id: "tu-1",
					command: "python flux3.py",
					startedAt: 400_000,
					endedAt: 400_000,
					result: "bg",
					shell: "bc7zss8ht",
				},
			],
			version: 2,
		},
	};
	const { clock, files, pane, tasks, toggle } = await setup(
		$,
		on,
		false,
		stored,
	);
	files[output] = "flux3 step 4/4\nflux3 exit=0\n\n[exited with code 0]\n";
	files[serving] = "listening on :3000\n";
	// the pane stays open over the reload, which raises session.start again
	await toggle();
	await $.session.start({ cwd: "/", surface: null, isInteractive: true });
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect((await workOf(ui)).tasks).toEqual([
			["⠋ python flux3.py  bg 10m", "flux3 step 4/4"],
			["⠋ bun run dev  bg 1m"],
		]);
		await ui.unmount();
	}

	await clock.advance(10_000);
	expect(tasks().map(({ id, status, last }) => [id, status, last])).toEqual([
		["bc7zss8ht", "completed", "flux3 exit=0"],
		["b1serve00", "running", "listening on :3000"],
	]);
	expect(stored.tasks?.version).toBeGreaterThan(3);
	for (const surface of ["terminal", "desktop"] as const) {
		const ui = await pane(surface);
		expect(await workOf(ui)).toEqual({
			mark: "⠋ 1 bg 1m",
			tasks: [["⠋ bun run dev  bg 1m", "listening on :3000"]],
			rows: ["○ python flux3.py  bg"],
			spinners: 2,
		});
		await ui.unmount();
	}
});

// a wheel tick over the pane body's row `row`, the window at the top of a
// tree that fits
const wheel = ($: Engine, row: number) =>
	$.ui.scroll({
		component: "Pane",
		requestId: "summary",
		offset: 0,
		by: 1,
		bodyRows: 40,
		contentRows: 40,
		origin: { kind: "person" },
		pointer: { column: 5, row },
	});

test("the wheel finds the list under the rows of background work, and counts the list's commands alone", async ($, on) => {
	const { bash, clock, files, historyAt, launch, moves, pane, toggle } =
		await setup($, on, true);
	await toggle();
	await launch("python bench.py", "Run the benchmark");
	await launch("bun test --watch");
	files[outputOf("python bench.py")] = "step 1/8\n";
	// as many as the list shows: with the two launched the history holds more
	for (let i = 0; i < HISTORY_ROWS; i++) {
		await bash(`echo ${i}`);
	}
	await clock.advance(10_000);
	// the pane drawn once, where the wheel then finds the list
	await (await pane("terminal")).unmount();
	// the header and the rule; recents of no work and the blank row under it;
	// the commands title; a task with its output line and one without
	const top = 2 + 3 + 1 + (2 + 1);

	// nothing to scroll: the pane moves
	await wheel($, top);
	expect(moves).toHaveLength(1);
	expect(historyAt()).toBe(0);

	await bash("echo one more");
	await (await pane("terminal")).unmount();
	// over the last row of background work the pane moves, over the list's
	// first the list does
	await wheel($, top - 1);
	expect(moves).toHaveLength(2);
	expect(historyAt()).toBe(0);
	await wheel($, top);
	expect(historyAt()).toBe(1);
	expect(moves).toHaveLength(2);
});

test("listed leaves out the commands whose shell runs; pinnedRows counts the rows above the list", () => {
	const task = (id: string, last?: string): BackgroundTask => ({
		id,
		type: "shell",
		status: "running",
		label: id,
		...(last === undefined ? {} : { last }),
	});
	const run = (id: string, bg?: string): CommandRun => ({
		id,
		command: id,
		startedAt: 0,
		endedAt: 0,
		result: bg === undefined ? "ok" : "bg",
		...(bg === undefined ? {} : { shell: bg }),
	});
	const runs = [run("c1"), run("c2", "s1"), run("c3", "s2")];
	// s2 is no task that runs: its command keeps its row
	expect(listed(runs, [task("s1")]).map((c) => c.id)).toEqual(["c1", "c3"]);
	expect(listed(runs, [])).toEqual(runs);

	expect(pinnedRows([])).toBe(0);
	expect(pinnedRows([task("a"), task("b", "step 1")])).toBe(3);
	// three shown, a line for the fourth, whose output line takes no row
	expect(
		pinnedRows([task("a", "x"), task("b"), task("c"), task("d", "y")]),
	).toBe(5);
});

test("uptime counts seconds, then minutes, then hours and minutes", () => {
	expect(uptime(0)).toBe("0s");
	expect(uptime(-5_000)).toBe("0s");
	expect(uptime(59_000)).toBe("59s");
	expect(uptime(60_000)).toBe("1m");
	expect(uptime(59 * 60_000 + 59_000)).toBe("59m");
	expect(uptime(60 * 60_000)).toBe("1h00m");
	expect(uptime((2 * 60 + 13) * 60_000)).toBe("2h13m");
	expect(uptime((26 * 60 + 5) * 60_000)).toBe("26h05m");
});

test("plainTree leaves out what the engine refuses in a text child, a clean node kept as it is", () => {
	const row = { type: "Text", props: {}, children: ["ok\tgo\rnow"] };
	const clean = { type: "Box", props: { key: "k" }, children: [row, "plain"] };
	// nothing refused: the same objects, so a Button keeps its handle
	expect(plainTree(clean)).toBe(clean);

	const dirty = {
		type: "Box",
		props: { key: "k" },
		children: [
			"a\u0003b",
			{
				type: "Text",
				props: { color: "red" },
				children: ["\u001b[31mred\u001b[0m\u009b\u007f", row],
			},
			row,
		],
	};
	const out = plainTree(dirty);
	expect(out).toEqual({
		type: "Box",
		props: { key: "k" },
		children: [
			"ab",
			{ type: "Text", props: { color: "red" }, children: ["red", row] },
			row,
		],
	});
	expect(out.children[2]).toBe(row);
	expect(plainTree("a\u0000b")).toBe("ab");
	expect(plainTree(null)).toBeNull();
	expect(plainTree(undefined)).toBeUndefined();
});

test("lastLine takes the last line that shows something, as a terminal would leave it", () => {
	expect(lastLine("a\nb\n")).toBe("b");
	expect(lastLine("a\n\n  \n")).toBe("a");
	expect(lastLine("")).toBeUndefined();
	expect(lastLine("\n\r\n \n")).toBeUndefined();
	// colors, cursor moves and a window title are not text
	expect(lastLine("\u001b[1;32mok\u001b[0m done\u001b[K\n")).toBe("ok done");
	expect(lastLine("\u001b]0;build\u0007compiling\u001b(B")).toBe("compiling");
	// a progress bar redraws its line in place: what stands last
	expect(lastLine("10%\r50%\r100%\r\n")).toBe("100%");
	expect(lastLine("step 1\nstep 2\r")).toBe("step 2");
	expect(lastLine("a\tb\u0000")).toBe("a b");
	// the C1 controls, which the engine refuses in a tree as it does the C0 ones
	expect(lastLine("a\u009bb\u0085")).toBe("ab");
	// a range of bytes that began inside a character
	expect(lastLine("\ufffd글 로그")).toBe("글 로그");
	expect(lastLine("x".repeat(300))).toHaveLength(200);
});

test("outputEnd reads the engine's closing line as how the task ended, and keeps it out of the last line", () => {
	// the endings 2.1.348 wrote to real output files
	expect(outputEnd("step 8/8\n\n[exited with code 0]\n")).toEqual({
		last: "step 8/8",
		status: "completed",
	});
	expect(outputEnd("Traceback\nValueError\n\n[exited with code 1]\n")).toEqual({
		last: "ValueError",
		status: "failed",
	});
	expect(outputEnd("exit=130\n\n[killed]\n")).toEqual({
		last: "exit=130",
		status: "killed",
	});
	// no output: the closing line alone
	expect(outputEnd("\n[exited with code 0]\n")).toEqual({
		status: "completed",
	});
	// output with no newline of its own, blank lines and \r after it
	expect(outputEnd("50%\r\n[exited with code 130]\r\n\n")).toEqual({
		last: "50%",
		status: "failed",
	});
	expect(outputEnd("x\n[exited with code -1]")).toEqual({
		last: "x",
		status: "failed",
	});
	// still running: the closing line is the last line, or is not one
	expect(outputEnd("step 3/8\n")).toEqual({ last: "step 3/8" });
	expect(outputEnd("[exited with code 0]\nstep 2\n")).toEqual({
		last: "step 2",
	});
	expect(outputEnd("[killed] worker 3\n")).toEqual({
		last: "[killed] worker 3",
	});
	expect(outputEnd("[exited with code x]\n")).toEqual({
		last: "[exited with code x]",
	});
	expect(outputEnd("")).toEqual({});
});

test("notifiedEnds takes each task id and status of a notification's text, the ends alone", () => {
	const block = (id: string, status?: string) =>
		[
			"<task-notification>",
			`<task-id>${id}</task-id>`,
			"<tool-use-id>toolu_01</tool-use-id>",
			`<output-file>/private/tmp/tasks/${id}.output</output-file>`,
			...(status === undefined ? [] : [`<status>${status}</status>`]),
			`<summary>Background command "x" ${status} (exit code 0)</summary>`,
			"</task-notification>",
		].join("\n");
	expect(notifiedEnds(block("bzgmlraqp", "completed"))).toEqual([
		["bzgmlraqp", "completed"],
	]);
	expect(
		notifiedEnds(
			[
				block("b1", "failed"),
				"some text between",
				block("b2", "killed"),
				block("b3", "running"),
				block("b4"),
				block("", "completed"),
			].join("\n"),
		),
	).toEqual([
		["b1", "failed"],
		["b2", "killed"],
	]);
	// the tags with no notification around them say nothing
	expect(
		notifiedEnds("<task-id>b5</task-id><status>completed</status>"),
	).toEqual([]);
	expect(notifiedEnds("")).toEqual([]);
});
