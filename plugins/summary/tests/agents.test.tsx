import type { AgentStatus, On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import { MAIN } from "../hooks/agents";
import {
	CRITTERS,
	critterOf,
	FRAME_MS,
	LOOKS,
	lookFor,
	lookOf,
	type Mood,
	moodOf,
	SPRITE_COLUMNS,
	SPRITE_ROWS,
	spritePixels,
	spriteRows,
	verbOf,
} from "../hooks/sprites";
import type { AgentRow } from "../types";

const MOODS: Mood[] = [
	"think",
	"read",
	"search",
	"write",
	"run",
	"web",
	"mcp",
	"chat",
	"work",
	"idle",
	"done",
	"failed",
	"killed",
];

const agent = (id: string, extra: Partial<AgentRow> = {}): AgentRow => ({
	id,
	label: id,
	model: "opus-5-6",
	description: "",
	startedAt: 0,
	status: "running",
	...extra,
});

const setup = ($: Engine, on: On) => {
	const clock = mock.clock(on, { now: 1_000_000 });
	const live: Record<string, AgentStatus> = {};
	let n = 0;
	on("session.start", (_, e) => ({ cwd: e.cwd }));
	on("command.register", (_, e) => ({ value: { command: e.name } }));
	on("agent.spawn", (_, e) => {
		const id = e.resume?.agentId ?? `a${++n}`;
		live[id] = "running";
		return { model: "claude-opus-5-6", agentId: id };
	});
	// only what the mod reads of an agent
	on("agent.list", () => ({
		value: Object.entries(live).map(([id, status]) => ({
			id,
			status,
			description: "",
			type: "fork",
		})) as never,
	}));
	on("tool.call", () => ({ result: "ok" }) as never);
	on("prompt.submit", (_, e) => ({ text: e.text }));
	// what a session's start asks for: no repository, gh or rtk, no pane open
	on("process.run", () => ({ deny: "ENOENT" }));
	on("command.list", () => ({ value: [] }));
	on("ui.panes", () => ({ value: [] }));
	let rows: AgentRow[] = [];
	on("state.set", (_, e, next) => {
		if (e.key === "agents") {
			rows = e.value as AgentRow[];
		}
		return next(e);
	});
	// the timer that asks the engine what each agent is up to
	const start = () =>
		$.session.start({ cwd: "/", surface: null, isInteractive: false });
	const spawn = (name: string, extra: object = {}) =>
		$.agent.spawn({
			tool_use_id: `tu-${name}`,
			prompt: "do it",
			description: `${name} task`,
			subagentType: "general-purpose",
			provider: { plugin: "engine", tier: "core" },
			parentModel: "claude-opus-5-6",
			background: true,
			fork: false,
			name,
			...extra,
		} as never);
	const pane = (surface: "terminal" | "desktop", bodyColumns: number) =>
		$.ui.mount({
			plugin: "summary",
			surface,
			component: "Pane",
			requestId: "summary",
			props: {
				title: "summary",
				isFocused: false,
				bodyColumns,
				placement: "dock",
				scroll: { offset: 0, bodyRows: 40 },
				view: {},
			},
		});
	// what the first agent's card, the one after the main agent's, says beside
	// its critter, row by row
	const words = async (surface: "terminal" | "desktop" = "terminal") => {
		const ui = await pane(surface, 100);
		const card = (await ui.findAll({ type: "Box" })).filter(
			(b) => b.props.height === SPRITE_ROWS,
		)[1];
		await ui.unmount();
		type Node = { children?: (Node | string)[] } | string;
		const text = (n: Node): string =>
			typeof n === "string" ? n : (n.children ?? []).map(text).join("");
		const [, beside] = (card?.children ?? []) as Node[];
		return typeof beside === "object" ? (beside.children ?? []).map(text) : [];
	};
	return { clock, live, pane, rows: () => rows, spawn, start, words };
};

test("each agent has a card with its critter, two a row, one a row in a narrow pane", async ($, on) => {
	const { pane, spawn } = setup($, on);
	for (const name of ["one", "two"]) {
		await spawn(name);
	}
	for (const surface of ["terminal", "desktop"] as const) {
		for (const [columns, perRow] of [
			[60, [2, 1]],
			[40, [1, 1, 1]],
		] as const) {
			const ui = await pane(surface, columns);
			const isCard = (b: { props: Record<string, unknown> }) =>
				b.props.height === SPRITE_ROWS;
			const boxes = await ui.findAll({ type: "Box" });
			expect(boxes.filter(isCard)).toHaveLength(3);
			expect(
				boxes
					.map(
						(b) =>
							((b.children ?? []) as { props?: Record<string, unknown> }[])
								.filter((c) => c.props !== undefined)
								.filter((c) => isCard(c as never)).length,
					)
					.filter((count) => count > 0),
			).toEqual([...perRow]);
			for (const name of ["main", "one", "two"]) {
				expect(
					await ui.find({ type: "Text", text: new RegExp(`^${name}$`) }),
				).toBeDefined();
			}
			await ui.unmount();
		}
	}
});

test("a card says what its agent does as its tool changes", async ($, on) => {
	const { pane, spawn } = setup($, on);
	await spawn("one");
	const verbs = async () => {
		const ui = await pane("terminal", 100);
		const found = await ui.find({
			type: "Text",
			text: /^[a-z ]+\.{1,3} *( Bash| github)?$/,
		});
		await ui.unmount();
		return found?.text;
	};
	expect(await verbs()).toMatch(/^(pondering|daydreaming|brewing)\./);
	await $.tool.call({ tool: "Bash", command: "ls", agentId: "a1" } as never);
	expect(await verbs()).toMatch(
		/^(hammering|crunching|tinkering)\.{1,3} * Bash$/,
	);
	await $.tool.call({ tool: "mcp__github__get", agentId: "a1" } as never);
	expect(await verbs()).toMatch(
		/^(zapping|plugged in|buzzing)\.{1,3} * github$/,
	);
});

test("an agent's status and tool pick its mood", () => {
	expect(moodOf(agent("a"))).toBe("think");
	expect(moodOf(agent("a", { tool: "Grep" }))).toBe("search");
	expect(moodOf(agent("a", { tool: "Edit" }))).toBe("write");
	expect(moodOf(agent("a", { tool: "WebFetch" }))).toBe("web");
	expect(moodOf(agent("a", { tool: "TodoWrite" }))).toBe("work");
	expect(moodOf(agent("a", { tool: "Bash", status: "idle" }))).toBe("idle");
	expect(moodOf(agent("a", { tool: "Bash", status: "done" }))).toBe("done");
});

test("every sprite fills its cells in every mood and frame", () => {
	for (const [look, { body, legs }] of CRITTERS.entries()) {
		expect([...body, ...legs].map((r) => r.length)).toEqual(Array(8).fill(8));
		for (const mood of MOODS) {
			for (let f = 0; f < 16; f++) {
				const rows = spriteRows(look, mood, f * FRAME_MS);
				expect(rows).toHaveLength(SPRITE_ROWS);
				for (const runs of rows) {
					expect(runs.map((r) => r.text).join("")).toHaveLength(SPRITE_COLUMNS);
				}
			}
		}
	}
});

test("an agent at work moves, one at rest holds its verb still", () => {
	const frames = (mood: Mood) =>
		new Set(
			[0, 1, 2, 3].map((f) =>
				JSON.stringify([
					spriteRows(0, mood, f * FRAME_MS),
					verbOf(mood, 0, f * FRAME_MS),
				]),
			),
		).size;
	expect(frames("run")).toBeGreaterThan(1);
	expect(frames("done")).toBe(1);
	expect(verbOf("done", 3, 12_345)).toBe("done!");
});

// agents spawned one after another
const crowd = (count: number) => {
	const list: AgentRow[] = [];
	for (let i = 0; i < count; i++) {
		const id = `agent-${i}`;
		list.push(agent(id, { look: lookFor(id, list) }));
	}
	return list;
};

const worn = (list: AgentRow[]) =>
	new Set(
		list.map((a) => {
			const { name, color } = critterOf(lookOf(a));
			return `${name} ${color}`;
		}),
	).size;

test("agents get critters of their own while there are enough, then other colors", () => {
	const list = crowd(40);
	const first = list.slice(0, CRITTERS.length);
	expect(new Set(first.map((a) => critterOf(lookOf(a)).name)).size).toBe(
		CRITTERS.length,
	);
	expect(worn(list)).toBe(40);
});

test("agents share a look only once every look is taken", () => {
	const list = crowd(LOOKS);
	expect(worn(list)).toBe(LOOKS);
	expect(lookFor("late", list)).toBeLessThan(LOOKS);
});

test("the first looks are the critters in their own colors", () => {
	for (const [look, { name, color }] of CRITTERS.entries()) {
		expect(critterOf(look)).toMatchObject({ name, color });
	}
});

test("an agent gets a critter no other has before one in another color", () => {
	const look = lookFor("new", []);
	const other = agent("x", { look: look + CRITTERS.length });
	expect(critterOf(lookFor("new", [other])).name).not.toBe(
		critterOf(look).name,
	);
});

test("no color hides what else a critter is drawn with", () => {
	// the cells painted like the body, left of what it holds
	const bodyCells = (look: number) =>
		spritePixels(look, "done", 0).map((row) =>
			row
				.slice(0, SPRITE_COLUMNS - 4)
				.map((color) => (color === critterOf(look).color ? "b" : "."))
				.join(""),
		);
	for (let look = 0; look < LOOKS; look++) {
		expect(bodyCells(look)).toEqual(bodyCells(look % CRITTERS.length));
	}
});

test("the time of an agent that rested goes on once it calls a tool again", async ($, on) => {
	const { clock, live, spawn, start, words } = setup($, on);
	await start();
	await spawn("one");
	await clock.advance(5_000);
	live.a1 = "idle";
	await clock.advance(1_000);
	const rested = (await words())[3];
	await clock.advance(10_000);
	// at rest it stands still
	expect(rested).toBe("6s opus-5-6");
	expect((await words())[3]).toBe(rested);

	live.a1 = "running";
	await $.tool.call({ tool: "Bash", command: "ls", agentId: "a1" } as never);
	for (const took of ["16s", "20s"]) {
		for (const surface of ["terminal", "desktop"] as const) {
			expect((await words(surface))[3]).toBe(`${took} opus-5-6`);
		}
		await clock.advance(4_000);
	}
});

test("an agent that wakes thinks until it calls a tool, one seen at work keeps its tool", async ($, on) => {
	const { clock, live, spawn, start, words } = setup($, on);
	await start();
	await spawn("one");
	await $.tool.call({ tool: "Bash", command: "ls", agentId: "a1" } as never);
	// the engine's list names it for the first time, at work as it was
	await clock.advance(1_000);
	expect((await words())[2]).toMatch(/ Bash$/);

	live.a1 = "idle";
	await clock.advance(1_000);
	live.a1 = "running";
	await clock.advance(1_000);
	expect((await words())[2]).toMatch(/^(pondering|daydreaming|brewing)\.+ *$/);

	await $.tool.call({ tool: "Read", file_path: "/x", agentId: "a1" } as never);
	await clock.advance(1_000);
	expect((await words())[2]).toMatch(/ Read$/);
});

test("a description of several lines takes the one row a card has for it", async ($, on) => {
	const { pane, spawn, words } = setup($, on);
	await spawn("one", { description: "line one\nline two\t \r\n three " });
	await spawn("two", { description: " \n" });
	for (const surface of ["terminal", "desktop"] as const) {
		expect((await words(surface)).slice(0, 2)).toEqual([
			"one",
			"line one line two three",
		]);
		const ui = await pane(surface, 100);
		const texts = await ui.findAll({ type: "Text" });
		await ui.unmount();
		expect(texts.filter((d) => /[\n\r\t]/.test(d.text))).toEqual([]);
		// cut, never wrapped, where the surface draws a character wider than counted
		for (const said of ["one", "line one line two three", "two", "…"]) {
			expect(texts.find((d) => d.text === said)?.props.wrap).toBe(
				"truncate-end",
			);
		}
	}
});

test("an agent resumed keeps its look though the one it gave way to is gone", async ($, on) => {
	const { clock, live, rows, spawn, start } = setup($, on);
	await start();
	const own = (a: AgentRow | undefined) =>
		a !== undefined && a.look === lookFor(a.id, []);
	// agents until one finds the critter its id points at taken
	do {
		await spawn("crew");
	} while (own(rows().at(-1)));
	const { id = "", look } = rows().at(-1) ?? {};

	// the others end and the next prompt clears them, then it ends too
	for (const other of Object.keys(live).filter((a) => a !== id)) {
		live[other] = "completed";
	}
	await clock.advance(1_000);
	await $.prompt.submit({
		text: "next",
		wait: false,
		origin: { kind: "composer" },
	});
	live[id] = "completed";
	await clock.advance(1_000);
	expect(rows().map((a) => [a.id, a.status])).toEqual([[id, "done"]]);

	await spawn("crew", { resume: { agentId: id } });
	expect(rows().map((a) => [a.id, a.status, a.look])).toEqual([
		[id, "running", look],
	]);
	// a new row would have had the critter its id points at
	expect(look).not.toBe(lookFor(id, []));
});

test("the card of an agent that ended goes after ten seconds, a failed or idle one stays", async ($, on) => {
	const { clock, live, pane, spawn } = setup($, on);
	await $.session.start({ cwd: "/", surface: null, isInteractive: false });
	for (const name of ["finished", "stopped", "failed", "resting", "busy"]) {
		await spawn(name);
	}
	const names = async () => {
		const ui = await pane("terminal", 60);
		const found = await ui.findAll({
			type: "Text",
			text: /^(finished|stopped|failed|resting|busy)$/,
		});
		await ui.unmount();
		// a failed agent's verb reads as its name does
		return [...new Set(found.map((f) => f.text))].sort();
	};
	// each is listed once before it ends
	await clock.advance(1_000);
	Object.assign(live, { a1: "completed", a3: "failed", a4: "idle" });
	await $.tool.call({ tool: "TaskStop", task_id: "stopped" } as never);
	delete live.a2;
	await clock.advance(5_000);
	expect(await names()).toEqual([
		"busy",
		"failed",
		"finished",
		"resting",
		"stopped",
	]);
	await clock.advance(10_000);
	expect(await names()).toEqual(["busy", "failed", "resting"]);
	// with none at work the last ones still go
	Object.assign(live, { a4: "completed", a5: "completed" });
	await clock.advance(12_000);
	expect(await names()).toEqual(["failed"]);
});

test("no subagent gets the main agent's cat while other critters are free", async ($, on) => {
	const { rows, spawn } = setup($, on);
	for (let i = 0; i < CRITTERS.length - 1; i++) {
		await spawn(`n${i}`);
	}
	expect(
		rows()
			.map((a) => critterOf(lookOf(a)).name)
			.sort(),
	).toEqual(
		CRITTERS.slice(1)
			.map((c) => c.name)
			.sort(),
	);
	expect(critterOf(MAIN.look).name).toBe("cat");
});
