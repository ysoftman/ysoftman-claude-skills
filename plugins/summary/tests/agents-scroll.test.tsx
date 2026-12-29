import type { Elements, On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import { agentsBox, cardRows } from "../hooks/agents";
import { cells } from "../hooks/format";
import { HISTORY_ROWS } from "../hooks/history";
import { SPRITE_ROWS } from "../hooks/sprites";
import { C } from "../hooks/theme";
import type { AgentRow } from "../types";

const SURFACES = ["terminal", "desktop"] as const;
type Surface = (typeof SURFACES)[number];

// two cards a line, and one
const WIDE = 60;
const NARROW = 40;

// a line of cards and the blank row under it
const LINE = SPRITE_ROWS + 1;

// the section's title, the cards and the blank row under them
const agentRows = (list: AgentRow[], inner: number) =>
	1 + cardRows(list, inner) + 1;

const agent = (
	id: string,
	status: AgentRow["status"] = "running",
): AgentRow => ({
	id,
	label: id,
	model: "opus-5-6",
	description: `${id} task`,
	startedAt: 0,
	status,
	look: 0,
	...(status === "running" ? {} : { endedAt: 1_000 }),
});

// the pane puts the main agent's card before them, at rest: no turn runs here
const crew = (n: number, status?: AgentRow["status"]) =>
	Array.from({ length: n }, (_, i) => agent(`n${i + 1}`, status));

type Drawn = {
	type?: string;
	props?: Record<string, unknown>;
	children?: (Drawn | string)[];
};

const kids = (d: Drawn) =>
	(d.children ?? []).filter(
		(c): c is Drawn => typeof c === "object" && c !== null,
	);

const text = (d: Drawn | string): string =>
	typeof d === "string" ? d : (d.children ?? []).map(text).join("");

const all = (d: Drawn): Drawn[] => [d, ...kids(d).flatMap(all)];

// the labels of the cards drawn, line by line
const linesOf = (root: Drawn) => {
	const isCard = (d: Drawn) => d.props?.height === SPRITE_ROWS;
	return all(root)
		.map((d) => kids(d).filter(isCard))
		.filter((cards) => cards.length > 0)
		.map((cards) =>
			cards.map((card) => text(kids(kids(card)[1] ?? {})[0] ?? "")),
		);
};

const titleOf = (root: Drawn) =>
	all(root)
		.filter((d) => d.type === "Text")
		.map(text)
		.find((s) => s.startsWith("agents"));

// the rows a tree takes where no text wraps
const rowsOf = (d: Drawn): number => {
	const p = d.props ?? {};
	const n = (key: string) => (p[key] ?? 0) as number;
	const rows = kids(d).map(rowsOf);
	const inside =
		d.type !== "Box"
			? ((p.rows as number | undefined) ?? 1)
			: p.height !== undefined
				? n("height")
				: p.flexDirection === "column"
					? rows.reduce((a, b) => a + b, 0) +
						n("rowGap") * Math.max(0, rows.length - 1)
					: Math.max(0, ...rows);
	return inside + n("marginTop") + n("marginBottom");
};

// the agents' section among the pane's boxes
const sectionAt = (root: Drawn) =>
	kids(root).findIndex((box) => titleOf(box) !== undefined);

// a tree taller than any drawn here, so its two ends do not overlap
const TREE = 100;

// the cards' first row in a tree of `contentRows`, by what is drawn from the
// section to the tree's end
const cardsTop = (root: Drawn, contentRows = TREE) =>
	contentRows -
	kids(root)
		.slice(sectionAt(root))
		.reduce((sum, box) => sum + rowsOf(box), 0) +
	1;

// `stored`: what the host holds as the test starts, a write landing on it
const setup = ($: Engine, on: On, stored: Record<string, unknown> = {}) => {
	mock.clock(on, { now: 1_000_000 });
	const held = new Map(
		Object.entries(stored).map(([key, value]) => [key, { value, version: 1 }]),
	);
	on("state.get", (_, e, next) => {
		const now = held.get(e.key);
		return now === undefined ? next(e) : { value: now as never };
	});
	on("state.set", (_, e) => {
		const version = held.get(e.key)?.version ?? 0;
		if (e.ifVersion !== undefined && e.ifVersion !== version) {
			return { value: { isSet: false as const, version } };
		}
		held.set(e.key, { value: e.value, version: version + 1 });
		return { value: { isSet: true as const, version: version + 1 } };
	});
	on("tool.call", () => ({ result: "ok" }) as never);
	on("classic.Stop", () => ({}));
	on("prompt.submit", (_, e) => ({ text: e.text }));
	let n = 0;
	on("agent.spawn", () => ({ model: "claude-opus-5-6", agentId: `a${++n}` }));
	// the engine beneath the wheel: the pane window moves
	const moves: number[] = [];
	on("ui.scroll", (_, e) => {
		moves.push(e.by);
		return {};
	});

	const mount = (surface: Surface, bodyColumns: number, offset = 0) =>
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
				scroll: { offset, bodyRows: 40 },
				view: {},
			},
		});
	const drawn = async (surface: Surface, bodyColumns: number, offset = 0) => {
		const ui = await mount(surface, bodyColumns, offset);
		const root = (await ui.drawn()) as unknown as Drawn;
		await ui.unmount();
		return root;
	};
	const press = async (surface: Surface, bodyColumns: number, key: string) => {
		const ui = await mount(surface, bodyColumns);
		await ui.press({ key });
		await ui.unmount();
	};
	// a wheel tick over the body's row `row`, the window at the tree's top
	// unless `view` says otherwise
	const wheel = (
		row: number | undefined,
		by: number,
		view: { offset: number; contentRows: number; bodyRows?: number } = {
			offset: 0,
			contentRows: TREE,
		},
		column = 5,
	) =>
		$.ui.scroll({
			component: "Pane",
			requestId: "summary",
			offset: view.offset,
			by,
			bodyRows: view.bodyRows ?? 40,
			contentRows: view.contentRows,
			origin: { kind: "person" },
			...(row === undefined ? {} : { pointer: { column, row } }),
		});
	return {
		drawn,
		held: (key: string) => held.get(key)?.value,
		mount,
		moves,
		press,
		set: (key: string, value: unknown) =>
			held.set(key, { value, version: (held.get(key)?.version ?? 0) + 1 }),
		wheel,
	};
};

test("▼ brings every agent into view a line at a time, ▲ goes back", async ($, on) => {
	const { drawn, press } = setup($, on);
	for (const { label } of crew(8)) {
		await $.agent.spawn({
			tool_use_id: `tu-${label}`,
			prompt: "do it",
			description: `${label} task`,
			subagentType: "general-purpose",
			provider: { plugin: "engine", tier: "core" },
			parentModel: "claude-opus-5-6",
			background: true,
			fork: false,
			name: label,
		} as never);
	}
	for (const surface of SURFACES) {
		for (const [columns, places] of [
			[WIDE, ["1-6", "3-8", "5-9"]],
			[NARROW, ["1-3", "2-4", "3-5", "4-6", "5-7", "6-8", "7-9"]],
		] as const) {
			const seen = new Set<string>();
			for (const [i, place] of places.entries()) {
				if (i > 0) {
					await press(surface, columns, "agents-down");
				}
				const root = await drawn(surface, columns);
				expect(titleOf(root)).toMatch(new RegExp(`^agents {2}${place}/9`));
				const lines = linesOf(root);
				expect(lines).toHaveLength(3);
				for (const label of lines.flat()) {
					seen.add(label);
				}
				// a button with nowhere to go is dim
				const dim = (key: string) =>
					all(root).find((d) => d.type === "Button" && d.props?.key === key)
						?.props?.dimColor;
				expect([dim("agents-up"), dim("agents-down")]).toEqual([
					i === 0,
					i === places.length - 1,
				]);
			}
			expect([...seen].sort()).toEqual([
				"main",
				...crew(8).map((a) => a.label),
			]);
			// one more at the end stays there
			await press(surface, columns, "agents-down");
			expect(titleOf(await drawn(surface, columns))).toContain(
				` ${places.at(-1)}/9`,
			);
			for (const _ of places) {
				await press(surface, columns, "agents-up");
			}
			expect(titleOf(await drawn(surface, columns))).toContain(
				` ${places[0]}/9`,
			);
		}
	}
});

test("three lines of cards or fewer draw no ▲/▼ and no place", async ($, on) => {
	const { drawn, moves, set, wheel } = setup($, on);
	for (const surface of SURFACES) {
		for (const [columns, count] of [
			[WIDE, 6],
			[NARROW, 3],
		] as const) {
			set("agents", crew(count - 1));
			const root = await drawn(surface, columns);
			expect(titleOf(root)).toBe(`agents  ${count - 1} running · 1 idle`);
			expect(linesOf(root).flat()).toEqual([
				"main",
				...crew(count - 1).map((a) => a.label),
			]);
			expect(
				all(root).filter((d) => String(d.props?.key).startsWith("agents-")),
			).toEqual([]);
			// nothing to scroll: the pane moves
			await wheel(cardsTop(root), 1);
			expect(moves.splice(0)).toEqual([1]);

			set("agents", crew(count));
			const more = await drawn(surface, columns);
			expect(titleOf(more)).toMatch(
				new RegExp(`^agents {2}1-${count}/${count + 1} · ${count} running`),
			);
			expect(all(more).some((d) => /more agents/.test(text(d)))).toBe(false);
		}
	}
});

test("the wheel moves the cards a line when over them, the pane elsewhere and past either end", async ($, on) => {
	const { drawn, held, moves, set, wheel } = setup($, on, {
		agents: crew(8),
	});
	const at = () => (held("scrollAt") as { agents?: number })?.agents ?? 0;
	for (const surface of SURFACES) {
		for (const [columns, last] of [
			[WIDE, 2],
			[NARROW, 6],
		] as const) {
			set("scrollAt", { crons: 0, mcp: 0 });
			const top = cardsTop(await drawn(surface, columns));
			const bottom = top + 3 * LINE - 2;

			// the title, the blank row under the cards, and no pointer at all
			for (const row of [top - 1, bottom + 1, undefined]) {
				await wheel(row, 1);
			}
			expect(moves.splice(0)).toEqual([1, 1, 1]);
			expect(at()).toBe(0);

			// at the top the wheel up is the pane's
			await wheel(top, -1);
			expect(moves.splice(0)).toEqual([-1]);

			// the first row of the cards and their last, ticks summed or not
			await wheel(top, 1);
			expect(at()).toBe(1);
			await wheel(bottom, 4);
			expect(at()).toBe(2);
			// the blank row between two lines
			await wheel(top + SPRITE_ROWS, -3);
			expect(at()).toBe(1);
			for (let i = 1; i < last; i++) {
				await wheel(top, 1);
			}
			expect(at()).toBe(last);
			expect(moves).toEqual([]);

			// at the end the wheel down is the pane's, whole
			await wheel(top, 3);
			expect(at()).toBe(last);
			expect(moves.splice(0)).toEqual([3]);
		}
	}
});

test("in a pane window moved down the wheel finds the cards where they show", async ($, on) => {
	const { drawn, held, moves, wheel } = setup($, on, { agents: crew(8) });
	const top = cardsTop(await drawn("terminal", WIDE), 80);
	// the window 20 rows above the cards, the wheel asking for one more
	await drawn("terminal", WIDE, top - 20);
	const view = { offset: top - 19, contentRows: 80 };
	expect(view.offset).toBeLessThan(80 - 40);
	const bottom = 20 + 3 * LINE - 2;
	await wheel(bottom + 1, 1, view);
	expect(moves.splice(0)).toEqual([1]);
	await wheel(bottom, 1, view);
	expect(moves).toEqual([]);
	expect(held("scrollAt")).toEqual({ crons: 0, mcp: 0, agents: 1 });
});

test("with cards past those shown, the wheel still finds the commands list", async ($, on) => {
	const { drawn, held, moves, press, set, wheel } = setup($, on, {
		agents: crew(8),
	});
	for (let i = 0; i <= HISTORY_ROWS; i++) {
		await $.tool.call({ tool: "Bash", command: `echo ${i}` } as never);
	}
	const isCommands = (d: Drawn) =>
		all(d).some((c) => c.type === "Text" && text(c) === "commands");
	for (const surface of SURFACES) {
		for (const columns of [30, NARROW, WIDE, 100]) {
			for (const scroll of [false, true]) {
				set("scrollAt", { crons: 0, mcp: 0 });
				set("historyAt", 0);
				if (scroll) {
					await press(surface, columns, "agents-down");
				}
				const root = await drawn(surface, columns);
				const boxes = kids(root);
				// the rows above the commands box as drawn, then its title
				const top =
					boxes
						.slice(0, boxes.findIndex(isCommands))
						.reduce((sum, box) => sum + rowsOf(box), 0) + 1;

				await wheel(top - 1, 1);
				expect(moves.splice(0)).toEqual([1]);
				expect(held("historyAt")).toBe(0);
				await wheel(top, 1);
				expect(held("historyAt")).toBe(1);
				await wheel(top + HISTORY_ROWS - 1, -1);
				expect(held("historyAt")).toBe(0);
				expect(moves).toEqual([]);
				// the cards stayed where they were
				expect(held("scrollAt")).toEqual({
					crons: 0,
					mcp: 0,
					...(scroll ? { agents: 1 } : {}),
				});
			}
		}
	}
});

test("past the cards shown, the main agent and those at work come first, then the idle, then the ended", async ($, on) => {
	const mixed = [
		agent("done1", "done"),
		agent("idle1", "idle"),
		agent("run1"),
		agent("failed1", "failed"),
		agent("run2"),
		agent("idle2", "idle"),
	];
	const { drawn, set } = setup($, on);
	for (const surface of SURFACES) {
		// what fits stays in the order it began
		set("agents", mixed.slice(0, 5));
		set("scrollAt", { crons: 0, mcp: 0 });
		expect(linesOf(await drawn(surface, WIDE))).toEqual([
			["main", "done1"],
			["idle1", "run1"],
			["failed1", "run2"],
		]);

		set("agents", [...mixed, agent("killed1", "killed"), agent("run3")]);
		expect(linesOf(await drawn(surface, WIDE))).toEqual([
			["main", "run1"],
			["run2", "run3"],
			["idle1", "idle2"],
		]);
		set("scrollAt", { crons: 0, mcp: 0, agents: 1 });
		expect(linesOf(await drawn(surface, WIDE))).toEqual([
			["run2", "run3"],
			["idle1", "idle2"],
			["done1", "failed1"],
		]);
		// one card a line, the first six no longer fit either
		set("agents", mixed);
		set("scrollAt", { crons: 0, mcp: 0 });
		expect(linesOf(await drawn(surface, NARROW))).toEqual([
			["main"],
			["run1"],
			["run2"],
		]);
	}
});

test("a place past the end of a shorter list is drawn, and left, from its last line", async ($, on) => {
	const { drawn, held, moves, press, set, wheel } = setup($, on);
	for (const surface of SURFACES) {
		set("agents", crew(8));
		set("scrollAt", { crons: 0, mcp: 0, agents: 4 });
		expect(titleOf(await drawn(surface, WIDE))).toContain(" 5-9/9 ");
		// the first ▲ moves the cards at once
		await press(surface, WIDE, "agents-up");
		expect(held("scrollAt")).toEqual({ crons: 0, mcp: 0, agents: 1 });

		// the wheel down has nowhere to go either
		set("scrollAt", { crons: 0, mcp: 0, agents: 4 });
		await wheel(cardsTop(await drawn(surface, WIDE)), 1);
		expect(moves.splice(0)).toEqual([1]);
	}
});

test("a prompt that clears the ended agents takes the place back with them", async ($, on) => {
	const { drawn, held, set } = setup($, on, {
		agents: [agent("run1"), ...crew(7, "done")],
		scrollAt: { crons: 0, mcp: 0, agents: 2 },
	});
	expect(titleOf(await drawn("terminal", WIDE))).toContain(" 5-9/9 ");
	await $.prompt.submit({
		text: "next",
		wait: false,
		origin: { kind: "composer" },
	});
	expect((held("agents") as AgentRow[]).map((a) => a.id)).toEqual(["run1"]);
	// the agents to come are seen from the first
	set("agents", crew(8));
	for (const surface of SURFACES) {
		expect(titleOf(await drawn(surface, WIDE))).toContain(" 1-6/9 ");
	}
});

test("a scrollAt stored before the cards scrolled works, and the boxes keep each other's place", async ($, on) => {
	const { drawn, held, press, set } = setup($, on, { agents: crew(8) });
	await $.classic.Stop({
		stop_hook_active: false,
		background_tasks: [],
		session_crons: ["1", "2", "3", "4", "5"].map((id) => ({
			id,
			schedule: `0 ${id} * * *`,
			recurring: true,
			prompt: `/job ${id}`,
		})),
	} as never);
	for (const surface of SURFACES) {
		set("scrollAt", { crons: 0, mcp: 0 });
		expect(titleOf(await drawn(surface, WIDE))).toContain(" 1-6/9 ");
		// a box moved alone writes no place for the cards
		await press(surface, WIDE, "crons-down");
		expect(Object.keys(held("scrollAt") as object).sort()).toEqual([
			"crons",
			"mcp",
		]);
		await press(surface, WIDE, "agents-down");
		expect(held("scrollAt")).toEqual({ crons: 1, mcp: 0, agents: 1 });
		await press(surface, WIDE, "crons-down");
		expect(held("scrollAt")).toEqual({ crons: 2, mcp: 0, agents: 1 });
	}
});

// a test a surface: 852 trees each
for (const surface of SURFACES) {
	test(`the section takes the rows agentRows says at any width and count (${surface})`, async ($, on) => {
		let els: Elements[Surface] | undefined;
		on("ui.render", { component: "Pane", requestId: "els" }, ($, e) => {
			const found = $.ui.resolve(e);
			els = found as Elements[Surface];
			const { Text } = found;
			return <Text>els</Text>;
		});
		const ui = await $.ui.mount({
			plugin: "summary",
			surface,
			component: "Pane",
			requestId: "els",
			props: {
				title: "els",
				isFocused: false,
				bodyColumns: 100,
				placement: "dock",
				scroll: { offset: 0, bodyRows: 40 },
				view: {},
			},
		});
		await ui.unmount();
		// every status at once, for the longest note
		const statuses = ["running", "idle", "done", "failed", "killed"] as const;
		const lists = Array.from({ length: 12 }, (_, i) =>
			crew(i + 1).map((a, j) => agent(a.id, statuses[j % statuses.length])),
		);
		const wrong: string[] = [];
		for (let width = 30; width <= 100; width++) {
			const inner = width - 2;
			for (const list of lists) {
				const box = agentsBox({
					els: els as Elements[Surface],
					t: 1_000_000,
					inner,
					list,
					// the last place, the longest to write
					offset: 99,
					onScroll: () => undefined,
				}) as unknown as Drawn;
				const [title, cards] = kids(box);
				// the title, its rule and the buttons fill the row, none wraps
				const parts = kids(title ?? {}).map((d) =>
					d.type === "Box" ? "▲ ▼" : text(d),
				);
				if (
					rowsOf(box) !== agentRows(list, inner) ||
					rowsOf(cards ?? {}) !== cardRows(list, inner) ||
					rowsOf(title ?? {}) !== 1 ||
					!/^─{3,}$/.test(parts[1] ?? "") ||
					cells(parts.join(" ")) !== inner
				) {
					wrong.push(`${width} columns, ${list.length} agents`);
				}
			}
		}
		expect(wrong).toEqual([]);
	});
}

test("where the counts once went under the title, the section still takes the rows agentRows says", async ($, on) => {
	const { drawn, set } = setup($, on);
	const two = [agent("run1"), agent("done1", "done")];
	const five = [
		agent("run1"),
		agent("idle1", "idle"),
		agent("done1", "done"),
		agent("failed1", "failed"),
		agent("killed1", "killed"),
	];
	const cases: [number, AgentRow[]][] = [
		[30, two],
		[60, five],
		// the counts once took two rows there
		...Array.from({ length: 22 }, (_, i): [number, AgentRow[]] => [
			30 + i,
			five,
		]),
	];
	for (const surface of SURFACES) {
		for (const [columns, list] of cases) {
			set("agents", list);
			const root = await drawn(surface, columns);
			const section = kids(root)[sectionAt(root)] ?? {};
			expect(titleOf(section)).toMatch(/^agents {2}/);
			expect([columns, rowsOf(kids(section)[0] ?? {})]).toEqual([columns, 1]);
			expect([columns, rowsOf(section)]).toEqual([
				columns,
				agentRows([agent("main", "idle"), ...list], columns - 2),
			]);
		}
	}
});

test("counts that do not fit the title's row are left out from the last, failures among the first", async ($, on) => {
	const { drawn } = setup($, on, {
		agents: [
			...crew(4),
			agent("done1", "done"),
			agent("failed1", "failed"),
			agent("killed1", "killed"),
		],
	});
	for (const surface of SURFACES) {
		for (const [columns, title] of [
			[
				100,
				"agents  1-6/8 · 4 running · 1 failed · 1 idle · 1 done · 1 stopped",
			],
			[WIDE, "agents  1-6/8 · 4 running · 1 failed · 1 idle"],
			[NARROW, "agents  1-3/8 · 4 running"],
			[30, "agents  1-3/8"],
		] as const) {
			expect(titleOf(await drawn(surface, columns))).toBe(title);
		}
	}
});

test("the cards stand on the rain and the shortcuts under it, no row of them wider than the pane", async ($, on) => {
	const { drawn } = setup($, on, { agents: crew(2) });
	for (const surface of SURFACES) {
		for (let columns = 30; columns <= 100; columns++) {
			const root = await drawn(surface, columns);
			// the desktop, without a Raster, holds its place with an empty box
			const boxes = kids(root)
				.slice(sectionAt(root))
				.filter((d) => rowsOf(d) > 0);
			expect(boxes.map((d) => d.type)).toEqual(
				surface === "terminal" ? ["Box", "Raster", "Box"] : ["Box", "Box"],
			);
			// the wheel finds the cards by these rows, so none may wrap
			const rows = kids(boxes.at(-1) ?? {});
			expect(rows.map(text).join(" ")).toMatch(/^ \/summary {2}close/);
			const wide = rows.filter((row) => {
				const parts = kids(row).map((d) => cells(text(d)));
				const gaps = ((row.props?.gap ?? 0) as number) * (parts.length - 1);
				const indent = (row.props?.paddingLeft ?? 0) as number;
				return parts.reduce((a, b) => a + b, gaps + indent) > columns - 2;
			});
			expect([columns, wide.map(text)]).toEqual([columns, []]);
		}
	}
});

// thousands of wheel ticks, which the 5 s a test has by default barely hold
const LONG = { timeoutMs: 20_000 };

// and by the wheel nowhere but where its rows are drawn
test("every list scrolls by its arrows and the wheel", LONG, async ($, on) => {
	const { drawn, held, moves, press, set, wheel } = setup($, on);
	const five = [1, 2, 3, 4, 5];
	set("agents", crew(8));
	const gain = { saved: 1, pct: 1, commands: 1 };
	set(
		"crons",
		five.map((n) => ({
			id: `c${n}`,
			schedule: "*/10 * * * *",
			recurring: true,
			prompt: `cron ${n}`,
		})),
	);
	set(
		"recent",
		[...five, 6, 7].map((n) => ({
			id: `w${n}`,
			at: 0,
			durationMs: 1_000,
			text: `work ${n} ${"long ".repeat(n * 3)}`.trim(),
		})),
	);
	set(
		"runs",
		five.map((n) => ({
			skills: [`skill${n}`],
			model: "opus-5-6",
			startedAt: 0,
			endedAt: 1_000,
			result: "done",
		})),
	);
	const boxes = {
		scheduled: "crons",
		recents: "recents",
		git: "git",
		skills: "skills",
		mcp: "mcp",
		rtk: "rtk",
		agents: "agents",
	} as const;
	const at = () => held("scrollAt") as Record<string, number>;
	const reset = () => set("scrollAt", { crons: 0, mcp: 0 });
	for (const isFull of [true, false]) {
		// what stands between the lists there or not, git's line short or long
		set(
			"rtk",
			isFull
				? {
						all: gain,
						project: gain,
						commands: five.map((n) => ({
							name: `command ${n}`,
							saved: `${9 - n}.0K`,
							pct: 50,
							count: n,
						})),
					}
				: null,
		);
		set(
			"pr",
			isFull
				? {
						branch: "feature/a-long-branch-name-for-its-title",
						number: 7,
						url: "https://github.com/o/r/pull/7",
						isDraft: false,
						review: "approved",
						ci: "success",
						unresolved: 0,
					}
				: null,
		);
		set("turns", isFull ? [{ ms: 65_000, ok: true }] : []);
		set("repo", {
			branch: isFull ? "feature/a-long-branch-name-for-its-title" : "main",
			ahead: 1,
			behind: 0,
			commits: five.map((n) => ({ hash: `h${n}`, at: 0, subject: `s${n}` })),
		});
		set(
			"mcp",
			(isFull ? five : []).map((n) => ({
				server: `server${n}`,
				tool: "t",
				calls: 1,
				running: 0,
				at: 0,
				result: "ok",
			})),
		);
		for (const surface of SURFACES) {
			for (const columns of [WIDE, NARROW, 100]) {
				reset();
				const root = await drawn(surface, columns);
				// the rows of each list, by what is drawn, and the columns where the
				// wheel finds it: all, or a half where two boxes share rows
				const sides = { left: 5, right: columns - 5 };
				const expected: Record<string, number[]> = {};
				const places: Record<string, (keyof typeof sides)[]> = {};
				let row = 0;
				for (const box of kids(root)) {
					const isPair = box.props?.gap !== undefined;
					for (const [i, part] of (isPair ? kids(box) : [box]).entries()) {
						const name = Object.entries(boxes).find(([title]) =>
							text(part).startsWith(title),
						)?.[1];
						if (name === undefined) {
							continue;
						}
						// a pull request's rows, above the commits, do not scroll, nor do
						// rtk's totals
						const still = name === "rtk" ? 1 : name === "git" && isFull ? 3 : 0;
						const first = row + rowsOf(kids(part)[0] ?? {}) + still;
						const end = row + rowsOf(part) - (isPair ? 0 : 1);
						expected[name] = Array.from(
							{ length: end - first },
							(_, n) => first + n,
						);
						places[name] = !isPair
							? ["left", "right"]
							: i === 0
								? ["left"]
								: ["right"];
					}
					row += rowsOf(box);
				}
				// side by side where the pane is wide enough for both
				expect(places.mcp).toEqual(
					!isFull ? undefined : columns === 100 ? ["right"] : ["left", "right"],
				);
				expect(Object.keys(expected)).toEqual(
					Object.values(boxes).filter(
						(b) => isFull || (b !== "mcp" && b !== "rtk"),
					),
				);
				// a tree the pane's window cuts, and one with blank rows to fill it,
				// which come under the last of the lists
				for (const view of [
					{ offset: 0, contentRows: row, bodyRows: row - 1 },
					{ offset: 0, contentRows: row, bodyRows: row },
					{ offset: 0, contentRows: row + 25, bodyRows: row + 25 },
				]) {
					for (const [side, column] of Object.entries(sides)) {
						const found: Record<string, number[]> = {};
						for (let r = 0; r < view.contentRows; r++) {
							reset();
							await wheel(r, 1, view, column);
							for (const name of Object.keys(expected)) {
								if ((at()[name] ?? 0) === 1) {
									found[name] = [...(found[name] ?? []), r];
								}
							}
						}
						expect(found).toEqual(
							Object.fromEntries(
								Object.entries(expected).filter(([name]) =>
									places[name]?.includes(side as keyof typeof sides),
								),
							),
						);
					}
				}

				for (const [name, rows] of Object.entries(expected)) {
					if (name === "agents") {
						continue;
					}
					reset();
					for (const [key, place] of [
						["down", 1],
						["down", 2],
						["down", 2],
						["up", 1],
					] as const) {
						await press(surface, columns, `${name}-${key}`);
						expect([name, at()[name]]).toEqual([name, place]);
					}
					// at the top the wheel up is the pane's
					reset();
					moves.splice(0);
					await wheel(
						rows[0],
						-1,
						{ offset: 0, contentRows: row },
						sides[places[name]?.[0] ?? "left"],
					);
					expect(moves).toEqual([-1]);
				}
			}
		}
	}
});

// the rtk box, and its rows under the title
const rtkBox = (root: Drawn) =>
	kids(root).find((box) => /^rtk( |─)/.test(text(box))) ?? {};
const rtkRows = (root: Drawn) =>
	all(rtkBox(root))
		.filter((d) => d.type === "Text" && d.props?.wrap === "truncate-end")
		.map(text);

const TOTAL = { saved: 849_132, pct: 24.9, commands: 12_123 };
const PROJECT = { saved: 32_793, pct: 24, commands: 429 };

const SAVED = [
	{ name: "read", saved: "600.0K", pct: 91.4, count: 11_031 },
	{ name: "git show v1.0.0:s...", saved: "150.0K", pct: 100, count: 1 },
	{ name: "검색 도구", saved: "75.5K", pct: 30.1, count: 980 },
	{ name: "go test ./...", saved: "9.0K", pct: 12, count: 3 },
];

test("rtk's totals share one row at any width: the word saved gives way, then their counts", async ($, on) => {
	const { drawn, set } = setup($, on);
	const full = "all 849k saved 24.9% ×12123  project 33k saved 24.0% ×429";
	const counted = "all 849k 24.9% ×12123  project 33k 24.0% ×429";
	const bare = "all 849k 24.9%  project 33k 24.0%";
	for (const commands of [undefined, SAVED]) {
		set("rtk", {
			all: TOTAL,
			project: PROJECT,
			...(commands === undefined ? {} : { commands }),
		});
		for (const surface of SURFACES) {
			for (let columns = 30; columns <= 100; columns++) {
				const root = await drawn(surface, columns);
				const said = columns >= 59 ? full : columns >= 47 ? counted : bare;
				// rtkRows takes only rows the surface cuts and never wraps
				expect([columns, rtkRows(root)[0]]).toEqual([columns, said]);
				// under 35 columns the surface cuts even the shortest
				expect([columns, cells(said) <= columns - 2]).toEqual([
					columns,
					columns >= 35,
				]);
				expect(rowsOf(rtkBox(root))).toBe(
					1 + 1 + (commands === undefined ? 0 : 3) + 1,
				);
			}
		}
	}
	// each as loud as its own share
	set("rtk", { all: { ...TOTAL, pct: 60 }, project: { ...PROJECT, pct: 9 } });
	for (const surface of SURFACES) {
		const box = rtkBox(await drawn(surface, 100));
		const look = (said: string) => {
			const props = all(box).find((d) => text(d) === said)?.props;
			return [props?.color, props?.bold === true];
		};
		expect(["849k saved", "60.0%", "33k saved", "9.0%"].map(look)).toEqual([
			[C.green, false],
			[C.green, true],
			[C.overlay, false],
			[C.overlay, false],
		]);
	}
});

test("in a narrow pane rtk's counts give way, then its shares, then its bars, the names last", async ($, on) => {
	const { drawn } = setup($, on, {
		rtk: { all: TOTAL, project: TOTAL, commands: SAVED },
	});
	for (const surface of SURFACES) {
		for (const [columns, rows] of [
			[
				54,
				[
					"read                 ██████████ 600.0K  91.4% ×11031",
					"git show v1.0.0:s... ██▌░░░░░░░ 150.0K 100.0%     ×1",
					"검색 도구            █▎░░░░░░░░  75.5K  30.1%   ×980",
				],
			],
			[
				53,
				[
					"read                 ██████████ 600.0K  91.4%",
					"git show v1.0.0:s... ██▌░░░░░░░ 150.0K 100.0%",
					"검색 도구            █▎░░░░░░░░  75.5K  30.1%",
				],
			],
			[
				46,
				[
					"read                 ██████████ 600.0K",
					"git show v1.0.0:s... ██▌░░░░░░░ 150.0K",
					"검색 도구            █▎░░░░░░░░  75.5K",
				],
			],
			[
				36,
				[
					"read                 ██████ 600.0K",
					"git show v1.0.0:s... █▌░░░░ 150.0K",
					"검색 도구            ▊░░░░░  75.5K",
				],
			],
			[
				30,
				[
					"read              ███ 600.0K",
					"git show v1.0.0:… ▊░░ 150.0K",
					"검색 도구         ▍░░  75.5K",
				],
			],
		] as const) {
			const root = await drawn(surface, columns);
			expect([columns, rtkRows(root).slice(1)]).toEqual([columns, [...rows]]);
		}
		// one row each at any width, every column where the row above has it
		for (let columns = 30; columns <= 120; columns++) {
			const root = await drawn(surface, columns);
			const rows = rtkRows(root).slice(1);
			expect(rows).toHaveLength(3);
			expect(new Set(rows.map(cells)).size).toBe(1);
			expect(cells(rows[0] ?? "")).toBeLessThanOrEqual(columns - 2);
			const bars = rows.map((r) => {
				const [before = "", drawnBar = ""] = r.split(/([█▉▊▋▌▍▎▏░]+)/);
				return `${cells(before)}+${cells(drawnBar)}`;
			});
			expect(new Set(bars).size).toBe(1);
		}
	}
});

test("rtk's rows are as loud as the share they saved, the empty end of a bar the faintest", async ($, on) => {
	const { drawn, set } = setup($, on, {
		rtk: { all: TOTAL, project: TOTAL, commands: SAVED },
	});
	set("scrollAt", { crons: 0, mcp: 0, rtk: 1 });
	for (const surface of SURFACES) {
		const box = rtkBox(await drawn(surface, 100));
		const colorOf = (said: string) =>
			all(box).find((d) => d.type === "Text" && text(d).trim() === said)?.props
				?.color;
		expect(["100.0%", "30.1%", "12.0%"].map(colorOf)).toEqual([
			C.green,
			C.yellow,
			C.overlay,
		]);
		expect(["██▌", "█▎", "▏"].map(colorOf)).toEqual([
			C.green,
			C.yellow,
			C.overlay,
		]);
		expect(colorOf("░".repeat(9))).toBe(C.surface1);
	}
});

test("an rtk value stored before the list draws the totals alone, the lists above it still under the wheel", async ($, on) => {
	const { drawn, held, wheel } = setup($, on, {
		rtk: { all: TOTAL, project: PROJECT },
		// as is a place in it past what there is
		scrollAt: { crons: 0, mcp: 0, rtk: 4 },
		runs: [1, 2, 3, 4].map((n) => ({
			skills: [`skill${n}`],
			model: "opus-5-6",
			startedAt: 0,
			endedAt: 1_000,
			result: "done",
		})),
	});
	for (const surface of SURFACES) {
		const root = await drawn(surface, WIDE);
		const box = rtkBox(root);
		expect(text(kids(box)[0] ?? {})).toMatch(/^rtk─+$/);
		expect(rtkRows(root)).toEqual([
			"all 849k saved 24.9% ×12123  project 33k saved 24.0% ×429",
		]);
		expect(rowsOf(box)).toBe(3);
	}
	const root = await drawn("terminal", WIDE);
	const at = kids(root).findIndex((box) => text(box).startsWith("skills"));
	const above = kids(root)
		.slice(0, at)
		.reduce((sum, box) => sum + rowsOf(box), 0);
	const contentRows = kids(root).reduce((sum, box) => sum + rowsOf(box), 0);
	await wheel(above + 1, 1, { offset: 0, contentRows, bodyRows: contentRows });
	expect(held("scrollAt")).toEqual({ crons: 0, mcp: 0, rtk: 4, skills: 1 });
});

test("side by side, the names of skills and servers are the last to be cut", async ($, on) => {
	const { drawn, set } = setup($, on);
	const rows = async (surface: Surface, title: string) => {
		// the narrowest pane with the two side by side: 34 cells each
		const root = await drawn(surface, 72);
		const box = all(root).find(
			(d) =>
				d.props?.flexDirection === "column" &&
				d.props.width === 34 &&
				text(d).startsWith(title),
		);
		return kids(box ?? {})
			.slice(1)
			.map(text);
	};
	set(
		"mcp",
		[
			{ server: "docs", tool: "search", agent: "issues" },
			{ server: "docs", tool: "a_tool_with_a_long_name", agent: "issues" },
			{ server: "a-server-of-23-letters-", tool: "search", agent: "issues" },
		].map((s) => ({ ...s, calls: 1, running: 0, at: 995_000, result: "ok" })),
	);
	const run = (name: string) => ({
		skills: [name],
		model: "sonnet-5-6",
		effort: "medium",
		startedAt: 0,
		endedAt: 5_000,
		result: "done",
	});
	const long = "a-skill-name-longer-than-half-a-pane";
	for (const surface of SURFACES) {
		expect(await rows(surface, "mcp")).toEqual([
			"✓ docs ×1 search @issues 5s",
			"✓ docs ×1 a_tool_with_… @issues 5s",
			"✓ a-server-of-23-letters- ×1 5s",
		]);
		for (const [name, row] of [
			["jira", "✓ jira sonnet-5-6 · medium 5s"],
			["sixteen-letters-", "✓ sixteen-letters- sonnet-5-6 5s"],
			["twenty-two-letters-now", "✓ twenty-two-letters-now sonnet 5s"],
			["a-skill-of-twenty-eight-char", "✓ a-skill-of-twenty-eight-char 5s"],
			[long, `✓ ${long.slice(0, 28)}… 5s`],
		] as const) {
			set("runs", [run(name)]);
			expect(await rows(surface, "skills")).toEqual([row]);
			expect(cells(row)).toBeLessThanOrEqual(34);
		}
	}
	set("mcp", [
		{
			server: "s".repeat(40),
			tool: "search",
			calls: 1,
			running: 0,
			at: 995_000,
			result: "ok",
		},
	]);
	expect(await rows("terminal", "mcp")).toEqual([`✓ ${"s".repeat(25)}… ×1 5s`]);
});
