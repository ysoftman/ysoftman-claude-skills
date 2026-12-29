import type { On } from "claude-code";
import type { Engine } from "claude-code/testing";
import { expect, mock, test } from "claude-code/testing";
import { DEFAULT_THEME, THEMES, type ThemeName } from "../hooks/palettes";
import { TERMINAL_DEFAULT } from "../hooks/rain";
import {
	CRITTERS,
	critterOf,
	LOOKS,
	MAIN_LOOK,
	SPRITE_COLUMNS,
	spritePixels,
} from "../hooks/sprites";
import { wear } from "../hooks/theme";

const NAMES = Object.keys(THEMES) as ThemeName[];
const OTHERS = NAMES.filter((name) => name !== DEFAULT_THEME);

const NOW = 1_000_000_000;
const ago = (seconds: number) => NOW - seconds * 1000;

// a session with something in every box, so every table of colors is drawn
const BUSY: Record<string, unknown> = {
	now: NOW,
	working: ago(35),
	model: "opus-5-6",
	main: { ask: "pick a theme", tool: "Bash" },
	shown: true,
	dirty: 2,
	agents: [
		{
			id: "a1",
			label: "reviewer",
			model: "sonnet-5-6",
			description: "review",
			startedAt: ago(42),
			status: "running",
			tool: "Read",
			look: 0,
		},
		{
			id: "a2",
			label: "explorer",
			model: "haiku-5-5",
			description: "search",
			startedAt: ago(13),
			status: "running",
			tool: "Grep",
			look: 2,
		},
		{
			id: "a3",
			label: "tester",
			model: "fable-5-2",
			description: "wait",
			startedAt: ago(240),
			endedAt: ago(165),
			status: "idle",
			look: 8,
		},
	],
	recent: [
		{ id: "w1", at: ago(120), durationMs: 64_000, tokens: 18_400, text: "one" },
		{
			id: "w2",
			at: ago(900),
			durationMs: 212_000,
			tokens: 52_100,
			text: "two",
		},
	],
	runs: [
		{
			skills: ["commit"],
			model: "sonnet-5-6",
			effort: "low",
			startedAt: ago(130),
			endedAt: ago(88),
			result: "done",
		},
		{
			skills: ["team"],
			model: "opus-5-6",
			startedAt: ago(1500),
			endedAt: ago(1200),
			result: "aborted",
		},
		{
			skills: ["lint-formatting"],
			model: "haiku-5-5",
			startedAt: ago(3000),
			endedAt: ago(2990),
			result: "failed",
		},
	],
	tasks: [
		{
			id: "b1",
			type: "shell",
			status: "running",
			label: "bun test --watch",
			startedAt: ago(725),
			last: "12 pass",
		},
	],
	crons: [
		{ id: "c1", schedule: "0 9 * * 1-5", recurring: true, prompt: "/standup" },
	],
	turns: [
		{ ms: 8_000, ok: true, model: "opus-5-6" },
		{ ms: 90_000, ok: false, model: "sonnet-5-6" },
		{ ms: 30_000, ok: true, model: "haiku-5-5" },
		{ ms: 60_000, ok: true, model: "fable-5-2" },
		{ ms: 20_000, ok: true },
	],
	commands: [
		{ id: "k1", command: "bun test", startedAt: ago(20) },
		{
			id: "k2",
			command: "biome check",
			startedAt: ago(60),
			endedAt: ago(59),
			result: "ok",
		},
		{
			id: "k3",
			command: "tsc",
			startedAt: ago(140),
			endedAt: ago(128),
			result: "failed",
		},
		{
			id: "k4",
			command: "rm -rf build",
			startedAt: ago(200),
			endedAt: ago(200),
			result: "denied",
		},
		{
			id: "k5",
			command: "sleep 9",
			startedAt: ago(260),
			endedAt: ago(250),
			result: "bg",
		},
	],
	mcp: [
		{
			server: "slack",
			tool: "read_channel",
			calls: 2,
			running: 0,
			at: ago(180),
			result: "ok",
		},
		{
			server: "atlassian",
			tool: "getJiraIssue",
			calls: 5,
			running: 0,
			at: ago(900),
			result: "failed",
			agent: "explorer",
		},
	],
	rtk: {
		all: { saved: 3_200_000, pct: 21.5, commands: 40_000 },
		project: { saved: 120_000, pct: 60, commands: 1_500 },
		commands: [
			{ name: "read", saved: "90.0M", pct: 90, count: 9_000 },
			{ name: "rg", saved: "30.0M", pct: 30, count: 20_000 },
			{ name: "go test", saved: "5.0M", pct: 10, count: 3 },
		],
	},
};

type Drawn = {
	type?: string;
	props?: Record<string, unknown>;
	children?: (Drawn | string)[];
};

const all = (d: Drawn): Drawn[] => [
	d,
	...(d.children ?? []).flatMap((c) =>
		typeof c === "object" && c !== null ? all(c) : [],
	),
];

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

// every color a tree is drawn in, the rain's cells and their fill included
const colorsOf = (root: Drawn) => {
	const drawn = new Set<string>();
	for (const { type, props = {} } of all(root)) {
		for (const key of ["color", "backgroundColor"]) {
			const color = props[key];
			if (typeof color === "string") {
				drawn.add(color);
			}
		}
		if (type === "Raster") {
			const bytes = Uint8Array.from(atob(props.cells as string), (c) =>
				c.charCodeAt(0),
			);
			const words = new Uint32Array(bytes.buffer);
			// a cell is its glyph, its color and its fill
			for (const [i, word] of words.entries()) {
				if (i % 3 !== 0 && word !== TERMINAL_DEFAULT) {
					drawn.add(hex(word));
				}
			}
		}
	}
	return drawn;
};

// the theme's colors by name that are among those drawn
const roles = (name: ThemeName, drawn: Set<string>) =>
	Object.entries(THEMES[name].colors)
		.filter(([, color]) => drawn.has(color))
		.map(([role]) => role);

// the colors of the other themes that this one has not
const foreign = (name: ThemeName) => {
	const own = new Set<string>(Object.values(THEMES[name].colors));
	return NAMES.filter((other) => other !== name)
		.flatMap((other) => Object.values(THEMES[other].colors))
		.filter((color) => !own.has(color));
};

// `kept`: what the store holds from the sessions before
const setup = ($: Engine, on: On, kept: Record<string, unknown> = {}) => {
	mock.clock(on, { now: NOW });
	const store = new Map(Object.entries(kept));
	on("store.get", (_, e) => ({ value: store.get(e.key) }));
	on("store.set", (_, e) => {
		store.set(e.key, e.value);
		return { value: undefined };
	});
	const held = new Map(
		Object.entries(BUSY).map(([key, value]) => [key, { value, version: 1 }]),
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
	on("session.start", (_, e) => ({ cwd: e.cwd }));
	on("command.register", (_, e) => ({ value: { command: e.name } }));
	// no repository, gh or rtk, and no other plugin's commands
	on("process.run", () => ({ deny: "ENOENT" }));
	on("command.list", () => ({ value: [] }));
	on("agent.list", () => ({ value: [] }));
	const panes: string[] = [];
	// the fill each open asked for
	const fills: unknown[] = [];
	on("ui.open", (_, e) => {
		if (!panes.includes(e.id)) {
			panes.push(e.id);
		}
		fills.push(e.backgroundColor);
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
			isShown: true,
			isFocused: false,
			isPlaced: true,
		})),
	}));
	const draw = async () => {
		const ui = await $.ui.mount({
			plugin: "summary",
			surface: "terminal",
			component: "Pane",
			requestId: "summary",
			props: {
				title: "summary",
				isFocused: false,
				bodyColumns: 60,
				placement: "dock",
				scroll: { offset: 0, bodyRows: 66 },
				view: {},
			},
		});
		const root = (await ui.drawn()) as unknown as Drawn;
		await ui.unmount();
		return root;
	};
	const run = async (args: string) =>
		(await $.command.run({ command: "summary", args } as never)) as {
			text?: string;
		};
	// The colors in use outlast a test: back to the default, here and in the
	// mod, whichever copy of them a test that follows reads.
	const restore = async () => {
		await run(`theme ${DEFAULT_THEME}`);
		wear(DEFAULT_THEME);
	};
	const start = () =>
		$.session.start({ cwd: "/", surface: null, isInteractive: false });
	// what the session holds, as a reload of the mod finds it
	const hold = (key: string, value: unknown) =>
		held.set(key, { value, version: (held.get(key)?.version ?? 0) + 1 });
	return { draw, fills, hold, panes, restore, run, start, store };
};

test("/summary theme <name> draws the pane in that theme, no color left of another", async ($, on) => {
	const { draw, restore, run, store } = setup($, on);
	const usual = roles(DEFAULT_THEME, colorsOf(await draw()));
	// the sample draws nearly every color, the fill under the rain among them
	expect(usual.length).toBeGreaterThanOrEqual(14);
	expect(usual).toContain("bg");
	try {
		for (const name of OTHERS) {
			const { text } = await run(`theme ${name}`);
			expect(text).toBe(`summary theme: ${name} (${THEMES[name].title})`);
			expect(store.get("theme")).toBe(name);
			const drawn = colorsOf(await draw());
			// what was drawn in a color of the default is drawn in this theme's
			expect([name, roles(name, drawn)]).toEqual([name, usual]);
			expect([name, foreign(name).filter((color) => drawn.has(color))]).toEqual(
				[name, []],
			);
		}
	} finally {
		await restore();
	}
});

test("/summary theme lists the themes and marks the one worn", async ($, on) => {
	const { restore, run } = setup($, on);
	const listed = async () => {
		const [title = "", ...lines] = ((await run("theme")).text ?? "").split(
			"\n",
		);
		// it names a theme to try, and no placeholder in angle brackets
		expect(title).toMatch(/Wear another: \/summary theme [a-z]+$/);
		expect(title).not.toMatch(/[<>]/);
		return lines;
	};
	try {
		expect(await listed()).toEqual(
			NAMES.map(
				(name) =>
					`${name === DEFAULT_THEME ? "●" : " "} ${name.padEnd(11)} ${THEMES[name].title}`,
			),
		);
		expect(NAMES).toEqual([
			"mocha",
			"tokyo",
			"rosepine",
			"dracula",
			"nord",
			"kanagawa",
			"gruvbox",
			"everforest",
			"matrix",
		]);
		// the theme it names to try is the one after the worn
		expect((await run("theme")).text).toContain("/summary theme tokyo\n");
		await run("theme nord");
		expect((await listed()).filter((line) => line.startsWith("●"))).toEqual([
			"● nord        Nord",
		]);
		expect((await run("theme")).text).toContain("/summary theme kanagawa\n");
		// "list" asks for the list too: it is no name that is not a theme
		expect((await run("theme list")).text).toBe((await run("theme")).text);
		await run("theme matrix");
		expect((await run("theme")).text).toContain("/summary theme mocha\n");
	} finally {
		await restore();
	}
});

test("a name that is no theme changes nothing and says which there are", async ($, on) => {
	const { draw, fills, panes, run, store } = setup($, on);
	const before = colorsOf(await draw());
	const { text = "" } = await run("theme solarized");
	expect(text.split("\n")[0]).toBe('No theme "solarized".');
	expect(text).toContain("● mocha");
	expect(text).toContain("  tokyo");
	expect(store.has("theme")).toBe(false);
	expect([panes, fills]).toEqual([[], []]);
	expect(colorsOf(await draw())).toEqual(before);
});

test("the pane's fill is the theme's: asked for as it opens, and anew when the theme changes", async ($, on) => {
	const { fills, panes, restore, run } = setup($, on);
	const fill = (name: ThemeName) => THEMES[name].colors.bg;
	try {
		// closed, a theme picked opens nothing
		await run("theme tokyo");
		expect([panes, fills]).toEqual([[], []]);
		await run("");
		expect([panes, fills]).toEqual([["summary"], [fill("tokyo")]]);
		// open, it stays as it is and takes the new fill
		await run("theme gruvbox");
		expect([panes, fills]).toEqual([
			["summary"],
			[fill("tokyo"), fill("gruvbox")],
		]);
		await run("");
		expect(panes).toEqual([]);
		await run("theme matrix");
		await run("");
		expect([panes, fills.at(-1), fills.length]).toEqual([
			["summary"],
			fill("matrix"),
			3,
		]);
	} finally {
		await restore();
	}
});

test("a session wears the theme picked in one before, the default when it knows none", async ($, on) => {
	const { draw, fills, restore, run, start, store } = setup($, on, {
		theme: "kanagawa",
	});
	try {
		await start();
		expect((await run("theme")).text).toContain("● kanagawa");
		await run("");
		expect(fills).toEqual([THEMES.kanagawa.colors.bg]);
		const drawn = colorsOf(await draw());
		expect(roles("kanagawa", drawn)).toContain("bg");
		expect(foreign("kanagawa").filter((color) => drawn.has(color))).toEqual([]);
		expect(store.get("theme")).toBe("kanagawa");
	} finally {
		await restore();
	}
});

test("a pane drawn after a reload wears the theme the session holds", async ($, on) => {
	const { draw, hold, restore } = setup($, on);
	// the mod's own variables start over; the session's values stay
	hold("theme", "dracula");
	try {
		const drawn = colorsOf(await draw());
		expect(roles("dracula", drawn)).toContain("bg");
		expect(foreign("dracula").filter((color) => drawn.has(color))).toEqual([]);
	} finally {
		await restore();
	}
});

for (const kept of ["solarized", 7, null]) {
	test(`a stored theme of ${JSON.stringify(kept)} is the default's`, async ($, on) => {
		const { fills, run, start } = setup($, on, { theme: kept });
		await start();
		expect((await run("theme")).text).toContain(`● ${DEFAULT_THEME}`);
		await run("");
		expect(fills).toEqual([THEMES[DEFAULT_THEME].colors.bg]);
	});
}

test("/summary help tells of the themes", async ($, on) => {
	const { run } = setup($, on);
	expect((await run("help")).text).toMatch(
		/^\/summary theme \[name\] {2}list the color themes, or wear one$/m,
	);
});

// how far apart two colors are for the eye, 1 alike to 21 black on white
const contrast = (a: string, b: string) => {
	const light = (color: string) => {
		const [r = 0, g = 0, bl = 0] = [1, 3, 5].map((at) => {
			const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
			return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [high = 0, low = 0] = [light(a), light(b)].sort((x, y) => y - x);
	return (high + 0.05) / (low + 0.05);
};

test("every theme has each color once and its text reads on its fill", () => {
	for (const name of NAMES) {
		const {
			bg,
			text,
			subtext,
			overlay,
			surface2,
			surface1,
			surface0,
			...hues
		} = THEMES[name].colors;
		const colors = Object.values(THEMES[name].colors);
		for (const color of colors) {
			expect([name, color]).toEqual([
				name,
				expect.stringMatching(/^#[0-9a-f]{6}$/),
			]);
		}
		expect([name, new Set(colors).size]).toEqual([name, colors.length]);
		expect([name, contrast(text, bg) >= 7]).toEqual([name, true]);
		expect([name, contrast(subtext, bg) >= 7]).toEqual([name, true]);
		expect([name, contrast(overlay, bg) >= 4.5]).toEqual([name, true]);
		// the surfaces lie behind text, each lighter than the fill
		expect([
			name,
			[surface0, surface1, surface2].map((s) => contrast(s, bg) > 1.1),
		]).toEqual([name, [true, true, true]]);
		for (const [hue, color] of Object.entries(hues)) {
			expect([name, hue, contrast(color, bg) >= 3]).toEqual([name, hue, true]);
		}
	}
});

test("in every theme a critter's coat hides nothing it is drawn with", () => {
	// the cells painted like the body, left of what it holds
	const bodyCells = (look: number) =>
		spritePixels(look, "done", 0).map((row) =>
			row
				.slice(0, SPRITE_COLUMNS - 4)
				.map((color) => (color === critterOf(look).color ? "b" : "."))
				.join(""),
		);
	// the same cells as it is written down: at rest it stands a row down
	const written = (look: number) => {
		const { body, legs } = critterOf(look);
		return [
			".".repeat(SPRITE_COLUMNS - 4),
			...[...body, legs[0]].map((row) =>
				[...row.slice(0, SPRITE_COLUMNS - 4)]
					.map((ink) => (ink === "b" ? "b" : "."))
					.join(""),
			),
		];
	};
	try {
		for (const name of NAMES) {
			wear(name);
			for (let look = 0; look < LOOKS; look++) {
				expect([name, look, bodyCells(look)]).toEqual([
					name,
					look,
					written(look),
				]);
			}
			// nor is any of them the lion's gold
			const gold = critterOf(MAIN_LOOK).color;
			expect([
				name,
				CRITTERS.flatMap((c) => [c.color, ...c.coats]).includes(gold),
			]).toEqual([name, false]);
			// a critter's own color is its theme's
			expect([name, critterOf(0).color]).toEqual([
				name,
				THEMES[name].colors.mauve,
			]);
		}
	} finally {
		wear(DEFAULT_THEME);
	}
});
