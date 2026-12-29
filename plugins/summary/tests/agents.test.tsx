import type { AgentStatus, On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import { MAIN } from "../hooks/agents";
import {
	CRITTERS,
	critterOf,
	FRAME_MS,
	isMoving,
	LOOKS,
	lookFor,
	lookOf,
	MAIN_LOOK,
	type Mood,
	moodOf,
	SPRITE_COLUMNS,
	SPRITE_ROWS,
	spritePixels,
	spriteRows,
	verbOf,
} from "../hooks/sprites";
import { C } from "../hooks/theme";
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
	for (const look of [...CRITTERS.keys(), MAIN_LOOK]) {
		const { body, legs } = critterOf(look);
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
	const frames = (look: number, mood: Mood) =>
		new Set(
			[0, 1, 2, 3].map((f) =>
				JSON.stringify([
					spriteRows(look, mood, f * FRAME_MS),
					verbOf(mood, look, f * FRAME_MS),
				]),
			),
		).size;
	for (const look of [0, MAIN_LOOK]) {
		expect(frames(look, "run")).toBeGreaterThan(1);
		expect(frames(look, "done")).toBe(1);
	}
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

test("no two critters stand alike: their outlines differ in five pixels or more", () => {
	// in another color the outline is all that tells two apart
	const outline = ({ body, legs }: (typeof CRITTERS)[number]) =>
		[...body, legs[0]].join("").replace(/[^.]/g, "#");
	const alike = CRITTERS.flatMap((a, i) =>
		CRITTERS.slice(i + 1).flatMap((b) => {
			const [mine, theirs] = [outline(a), outline(b)];
			const apart = [...mine].filter((ch, k) => ch !== theirs[k]).length;
			return apart < 5 ? [`${a.name} ${b.name} ${apart}`] : [];
		}),
	);
	expect(alike).toEqual([]);
});

test("a shut eye is the critter's own color darkened, not gray, and covers its white", () => {
	// the eyes of a critter at rest, which stands a pixel down
	const eyes = (look: number, mood: Mood) => {
		const grid = spritePixels(look, mood, 0);
		return critterOf(look).body.flatMap((row, r) =>
			[...row].flatMap((ink, c) => (ink === "e" ? [grid[r + 1]?.[c]] : [])),
		);
	};
	const channels = (color = "") =>
		[1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
	const [open] = eyes(0, "done");
	for (const look of [...Array(LOOKS).keys(), MAIN_LOOK]) {
		expect(new Set(eyes(look, "done"))).toEqual(
			new Set(eyes(look, "done").length > 0 ? [open] : []),
		);
		const { color } = critterOf(look);
		for (const shut of eyes(look, "idle")) {
			expect([look, shut === open, shut === C.overlay]).toEqual([
				look,
				false,
				false,
			]);
			// between the open eye and the body channel by channel, so darker
			// than the body and lighter than the eye
			const [dark, lid, light] = [open, shut, color].map(channels);
			for (const [i, value] of (lid ?? []).entries()) {
				const ends = [dark?.[i] ?? 0, light?.[i] ?? 0];
				expect(value).toBeGreaterThanOrEqual(Math.min(...ends));
				expect(value).toBeLessThanOrEqual(Math.max(...ends));
			}
			const sum = (list: number[] = []) => list.reduce((a, b) => a + b, 0);
			expect(sum(lid)).toBeGreaterThan(sum(dark));
			expect(sum(lid)).toBeLessThan(sum(light));
		}
	}
	// in another color the lid is another too
	const cat = CRITTERS.findIndex((c) => c.name === "cat");
	expect(eyes(cat + CRITTERS.length, "idle")).not.toEqual(eyes(cat, "idle"));
	// the frog's eyes have whites, gone while it sleeps
	const frog = CRITTERS.findIndex((c) => c.name === "frog");
	const whites = (mood: Mood) =>
		spritePixels(frog, mood, 0)
			.flatMap((line) => line.slice(0, SPRITE_COLUMNS - 4))
			.filter((color) => color === C.text).length;
	expect([whites("done"), whites("idle")]).toEqual([2, 0]);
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

test("the first ten subagents get every critter once, the cat too, in its own color", async ($, on) => {
	const { rows, spawn } = setup($, on);
	for (let i = 0; i < CRITTERS.length; i++) {
		await spawn(`n${i}`);
	}
	expect(
		rows()
			.map((a) => {
				const { name, color } = critterOf(lookOf(a));
				return `${name} ${color}`;
			})
			.sort(),
	).toEqual(CRITTERS.map((c) => `${c.name} ${c.color}`).sort());
	expect(CRITTERS.map((c) => c.name)).toContain("cat");
});

test("the main agent is a lion no subagent ever gets", () => {
	expect(MAIN).toEqual({ id: "main", look: MAIN_LOOK });
	expect(critterOf(MAIN_LOOK).name).toBe("lion");
	expect(CRITTERS.map((c) => c.name)).not.toContain("lion");
	// once every look is taken too
	const list = crowd(LOOKS + 5);
	expect(list.map(lookOf)).not.toContain(MAIN_LOOK);
	for (const count of [0, 1, CRITTERS.length, LOOKS - 1, LOOKS, list.length]) {
		const others = list.slice(0, count);
		for (let i = 0; i < 40; i++) {
			const look = lookFor(`late-${i}`, others);
			expect(look).not.toBe(MAIN_LOOK);
			// its row among theirs changes nobody's look
			expect(lookFor(`late-${i}`, [MAIN, ...others])).toBe(look);
			expect(lookFor(`late-${i}`, [...others, MAIN])).toBe(look);
		}
	}
});

test("the lion's gold is no other critter's color", () => {
	const gold = critterOf(MAIN_LOOK).color.toLowerCase();
	const others = [
		...CRITTERS.flatMap((c) => [c.color, ...c.coats]),
		...Array.from({ length: LOOKS }, (_, look) => critterOf(look).color),
	];
	expect(others.map((color) => color.toLowerCase())).not.toContain(gold);
});

// two breaths of the halo, frame by frame
const TIMES = Array.from({ length: 16 }, (_, f) => f * FRAME_MS);

// how many pixels a pixel is from the nearest corner, across and down
const fromCorner = (r: number, c: number) =>
	Math.min(r, SPRITE_ROWS * 2 - 1 - r) + Math.min(c, SPRITE_COLUMNS - 1 - c);

// The columns right of the lion at t, where only its prop hides the halo: each
// pixel's color, and the prop's. A critter whose steps fall with the lion's
// holds the same prop, with no halo behind it.
const besideLion = (mood: Mood, t: number) => {
	const plain = spritePixels(MAIN_LOOK % 4, mood, t);
	return spritePixels(MAIN_LOOK, mood, t).flatMap((line, r) =>
		[8, 9, 10].map((c) => ({ r, c, color: line[c], prop: plain[r]?.[c] })),
	);
};

test("a halo fills the pane around the lion and behind its prop, but for its round corners", () => {
	const gold = critterOf(MAIN_LOOK).color;
	for (const mood of MOODS) {
		for (const t of TIMES) {
			const grid = spritePixels(MAIN_LOOK, mood, t);
			// a pixel beside a corner may be left out with it, none further in
			const bare = grid.flatMap((line, r) =>
				line.flatMap((color, c) =>
					color === undefined && fromCorner(r, c) > 1 ? [[r, c]] : [],
				),
			);
			expect([mood, t, bare]).toEqual([mood, t, []]);
			// the corners always are, but where the prop lies on one
			expect([mood, t, grid[0]?.[0], grid.at(-1)?.[0]]).toEqual([
				mood,
				t,
				undefined,
				undefined,
			]);
			for (const { r, c, color, prop } of besideLion(mood, t)) {
				if (prop !== undefined || fromCorner(r, c) === 0) {
					expect([mood, t, r, c, color]).toEqual([mood, t, r, c, prop]);
				}
				// the lion would be lost in its own color
				expect(prop === undefined && color === gold).toBe(false);
			}
		}
	}
	// at work and at rest, a step whose prop leaves all four in view
	for (const mood of ["mcp", "idle"] as const) {
		const open = TIMES.map((t) => spritePixels(MAIN_LOOK, mood, t)).some(
			(grid) =>
				[grid[0], grid.at(-1)].every(
					(line) => line?.[0] === undefined && line?.at(-1) === undefined,
				),
		);
		expect([mood, open]).toEqual([mood, true]);
	}
});

test("the halo breathes while the main agent works and holds still at rest", () => {
	const light = (color: string) =>
		[1, 3, 5].reduce(
			(sum, i) => sum + Number.parseInt(color.slice(i, i + 2), 16),
			0,
		);
	for (const mood of MOODS) {
		const lights = new Map<string, Set<number>>();
		for (const t of TIMES) {
			for (const { r, c, color, prop } of besideLion(mood, t)) {
				if (prop === undefined && color !== undefined) {
					const key = `${r},${c}`;
					lights.set(key, (lights.get(key) ?? new Set()).add(light(color)));
				}
			}
		}
		const most = Math.max(...[...lights.values()].map((seen) => seen.size));
		if (isMoving(mood)) {
			expect([mood, most > 1]).toEqual([mood, true]);
		} else {
			expect([mood, most]).toEqual([mood, 1]);
		}
	}
	// with a prop that stands still too, so does the whole sprite
	for (const mood of ["failed", "killed"] as const) {
		const grids = TIMES.map((t) =>
			JSON.stringify(spritePixels(MAIN_LOOK, mood, t)),
		);
		expect(new Set(grids).size).toBe(1);
	}
});

test("no other critter has a halo", () => {
	// painted or not, left of the prop
	const shape = (row: ArrayLike<string | undefined>) =>
		Array.from({ length: SPRITE_COLUMNS - 4 }, (_, c) =>
			row[c] === undefined || row[c] === "." ? "." : "#",
		).join("");
	for (let look = 0; look < LOOKS; look++) {
		const { body, legs } = critterOf(look);
		const blank = "........";
		// standing, and a pixel up in a hop
		const poses = [
			[blank, ...body, legs[0]],
			[...body, legs[1], blank],
		].map((rows) => rows.map(shape).join("\n"));
		const others = MOODS.flatMap((mood) =>
			TIMES.map((t) => spritePixels(look, mood, t).map(shape).join("\n")),
		).filter((drawn) => !poses.includes(drawn));
		expect([look, others]).toEqual([look, []]);
		// nor right of it, under the cross of one that failed
		expect(
			spritePixels(look, "failed", 0)
				.slice(3)
				.flatMap((line) => line.slice(8))
				.filter((color) => color !== undefined),
		).toEqual([]);
	}
});

test("the main agent's name is bold gold at work and at rest, a subagent's only at work in its own color", async ($, on) => {
	const { clock, live, pane, spawn, start } = setup($, on);
	const gold = critterOf(MAIN_LOOK).color;
	await start();
	await spawn("one");
	// the hint line tells the mod whether a main turn runs
	const turn = async (isWorking: boolean) => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			component: "PromptHint",
			requestId: "prompt-hint",
			props: { isDraft: false, isWorking, hint: "? for shortcuts" },
		});
		await ui.unmount();
		await clock.advance(1_000);
	};
	const shows = async (
		counts: string,
		names: Record<string, { bold: boolean; color: string }>,
	) => {
		for (const surface of ["terminal", "desktop"] as const) {
			const ui = await pane(surface, 100);
			expect(
				await ui.find({
					type: "Text",
					text: new RegExp(`^agents +${counts}$`),
				}),
			).toBeDefined();
			for (const [name, look] of Object.entries(names)) {
				const drawn = await ui.find({
					type: "Text",
					text: new RegExp(`^${name}$`),
				});
				expect([surface, name, drawn?.props]).toEqual([
					surface,
					name,
					expect.objectContaining(look),
				]);
			}
			await ui.unmount();
		}
	};
	const main = { bold: true, color: gold };
	const { color } = critterOf(lookFor("a1", []));

	await shows("1 running · 1 idle", { main, one: { bold: true, color } });
	await turn(true);
	await shows("2 running", { main, one: { bold: true, color } });

	live.a1 = "idle";
	await turn(false);
	await shows("2 idle", { main, one: { bold: false, color: C.subtext } });
});
