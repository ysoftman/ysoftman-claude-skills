import type { AgentRow } from "../types";
import { C, colorOf, type Paint, rgb } from "./theme";

// A sprite is drawn in half blocks, two pixels a cell, so a pixel is about
// square: SPRITE_COLUMNS cells wide and SPRITE_ROWS cells high.
export const SPRITE_COLUMNS = 11;
export const SPRITE_ROWS = 4;

const PIXEL_ROWS = SPRITE_ROWS * 2;

// a sprite's frame holds this long
export const FRAME_MS = 250;

// a verb holds this long before the next one takes over
const VERB_MS = 5000;

const ROSE = "#f5e0dc";
const BROWN = "#b08968";
// the main agent's alone: deeper than the chick's yellow, less red than the fox
const GOLD = "#e5a50a";

const EYE = "#1e1e2e";

// what a pixel's letter paints, for every critter and prop; "b" is the
// critter's own color and "." shows the pane
const INK: Record<string, Paint> = {
	d: "surface1",
	e: EYE,
	l: ROSE,
	w: "text",
	p: "pink",
	o: "peach",
	c: "sky",
	y: "yellow",
	g: "overlay",
	n: BROWN,
	r: "red",
	u: "blue",
	t: "green",
	// the white of an eye, which its lid covers when shut
	s: "text",
	// the lion's mane and crown
	m: "#9a4f16",
	k: "#fff1a8",
};

type Critter = {
	name: string;
	color: string;
	// what it wears once every critter is out in its own color, those least
	// like the ones before first. None is close to its color or to what else it
	// is drawn with: a rose cat would lose its belly
	coats: string[];
	// six rows of eight pixels, "e" its eyes and "s" their whites
	body: string[];
	// the row under them, one a step
	legs: [string, string];
};

// A critter as written down: its color and coats by the theme's names, read
// from the theme as they are asked for.
const critter = ({
	color,
	coats,
	...rest
}: Omit<Critter, "color" | "coats"> & {
	color: Paint;
	coats: Paint[];
}): Critter => ({
	...rest,
	get color() {
		return colorOf(color);
	},
	get coats() {
		return coats.map(colorOf);
	},
});

export const CRITTERS: Critter[] = [
	critter({
		name: "cat",
		color: "mauve",
		coats: [BROWN, "green", "sky", "yellow", "red", "peach"],
		body: [
			"b......b",
			"bp....pb",
			"bbbbbbbb",
			"bebbbbeb",
			"bbbppbbb",
			".bllllb.",
		],
		legs: [".b.bb.b.", "..b..b.."],
	}),
	critter({
		name: "robot",
		color: "sky",
		coats: ["peach", ROSE, "mauve", "blue", "red", BROWN],
		body: [
			"...yy...",
			"gbbbbbbg",
			"bddddddb",
			"bdtddtdb",
			"bddwwddb",
			".bbbbbb.",
		],
		legs: [".bb..bb.", "..b..b.."],
	}),
	critter({
		name: "frog",
		color: "green",
		coats: ["red", "yellow", "blue", "peach", "sky", "mauve"],
		body: [
			".bb..bb.",
			"bsebbesb",
			"bbbbbbbb",
			"bddddddb",
			"bllllllb",
			".bllllb.",
		],
		legs: ["bb.bb.bb", ".bb..bb."],
	}),
	critter({
		name: "fox",
		color: "peach",
		coats: ["sky", "mauve", "red", "green", "yellow", "blue"],
		body: [
			"b......b",
			"bbb..bbb",
			"bbbbbbbb",
			"lebbbbel",
			".llbbll.",
			"..lddl..",
		],
		legs: ["..b..b..", ".b....b."],
	}),
	critter({
		name: "octopus",
		color: "red",
		coats: ["green", "blue", "peach", "mauve", "sky", "yellow"],
		body: [
			"..bbbb..",
			".bbbbbb.",
			".bebbeb.",
			".bbbbbb.",
			"bbbbbbbb",
			"b.b..b.b",
		],
		legs: ["b.b..b.b", ".b.bb.b."],
	}),
	critter({
		name: "chick",
		color: "yellow",
		coats: ["blue", "red", ROSE, BROWN, "mauve", "sky"],
		body: [
			"...b....",
			"..bbbb..",
			".bebbeb.",
			".bboobb.",
			"bbbbbbbb",
			".bbbbbb.",
		],
		legs: ["..o..o..", ".o....o."],
	}),
	critter({
		name: "penguin",
		color: "blue",
		coats: ["yellow", "red", BROWN, "sky", "green", "mauve"],
		body: [
			"..bbbb..",
			".bbbbbb.",
			".wewwew.",
			".wwooww.",
			"bbwwwwbb",
			"b.wwww.b",
		],
		legs: ["..oo.oo.", ".oo.oo.."],
	}),
	critter({
		name: "bunny",
		color: ROSE,
		coats: ["mauve", "peach", "green", "red", BROWN, "sky"],
		body: [
			".bb..bb.",
			".bp..pb.",
			".bp..pb.",
			"bbbbbbbb",
			"bebbbbeb",
			"bbbppbbb",
		],
		legs: [".bb..bb.", "..b..b.."],
	}),
	critter({
		name: "ghost",
		color: "lavender",
		coats: [ROSE, BROWN, "green", "red", "peach", "sky"],
		body: [
			"..bbbb..",
			".bbbbbb.",
			"bbebbebb",
			"bbebbebb",
			"bbbddbbb",
			"bbbbbbbb",
		],
		legs: ["b.bb.bb.", ".bb.bb.b"],
	}),
	critter({
		name: "bear",
		color: BROWN,
		coats: ["mauve", "sky", "yellow", "red", "blue", "green"],
		body: [
			"bb....bb",
			"blbbbblb",
			"bbbbbbbb",
			"bebbbbeb",
			"bblddlbb",
			".bllllb.",
		],
		legs: [".bb..bb.", "..b..b.."],
	}),
];

// A look is a critter and what it wears: critter + CRITTERS.length * coat,
// coat 0 its own color. So the first looks are the critters as listed.
const COATS = 1 + Math.min(...CRITTERS.map((c) => c.coats.length));
export const LOOKS = CRITTERS.length * COATS;

// the main agent's look, past those lookFor hands out
export const MAIN_LOOK = LOOKS;

const LION: Critter = {
	name: "lion",
	color: GOLD,
	coats: [],
	body: [
		".k.kk.k.",
		"bkkrrkkb",
		"mmbbbbmm",
		"mbebbebm",
		"mmbddbmm",
		".mmllmm.",
	],
	legs: [".bb..bb.", "..b..b.."],
};

type Prop = {
	// the sprite's row its first row lies on
	top: number;
	// four pixels wide, over the critter's last column
	frames: string[][];
};

export type Mood =
	| "think"
	| "read"
	| "search"
	| "write"
	| "run"
	| "web"
	| "mcp"
	| "chat"
	| "work"
	| "idle"
	| "done"
	| "failed"
	| "killed";

const PROPS: Record<Mood, Prop> = {
	// a question, then a bulb that lights
	think: {
		top: 0,
		frames: [
			[".www", "...w", "..w.", "....", "..w."],
			[".www", "...w", "..w.", "....", "..w."],
			["....", ".www", "...w", "..w.", "....", "..w."],
			[".yyy", ".yyy", "..y.", "..g."],
		],
	},
	// a book, read line by line, then its page turning
	read: {
		top: 3,
		frames: [
			["wwww", "wggw", "wwww", "wwww", "rrrr"],
			["wwww", "wwww", "wggw", "wwww", "rrrr"],
			["wwww", "wwww", "wwww", "wggw", "rrrr"],
			["...w", ".www", "wwww", "wwww", "rrrr"],
		],
	},
	// a lens that looks about
	search: {
		top: 2,
		frames: [
			[".gg.", "gccg", ".gg.", "...n"],
			["....", ".gg.", "gwcg", ".ggn"],
			[".gg.", "gcwg", ".gg.", "...n"],
			["....", ".gg.", "gccg", ".ggn"],
		],
	},
	// a pencil and the line it leaves
	write: {
		top: 3,
		frames: [
			["...y", "..y.", ".y..", "g...", "...."],
			["...y", "..y.", ".y..", "g...", "w..."],
			["...r", "...y", "..y.", ".g..", "ww.."],
			["...r", "...y", "...y", "..g.", "www."],
		],
	},
	// a hammer: up, up, down with a spark
	run: {
		top: 3,
		frames: [
			[".ggg", "..n.", "..n.", "....", "...."],
			[".ggg", "..n.", "..n.", "....", "...."],
			["....", "...g", ".nng", "...g", "..y."],
			["....", "...g", ".nng", ".y.g", "y..y"],
		],
	},
	// a globe that turns
	web: {
		top: 3,
		frames: [
			[".ut.", "uttu", "utuu", ".uu."],
			[".tu.", "ttuu", "tuut", ".uu."],
			[".uu.", "tuut", "uutt", ".ut."],
			[".uu.", "uutt", "uttu", ".tu."],
		],
	},
	// a bolt
	mcp: {
		top: 2,
		frames: [
			["..yy", ".yy.", "yyyy", "..y.", ".y.."],
			["..ww", ".ww.", "wwww", "..w.", ".w.."],
			["..yy", ".yy.", "yyyy", "..y.", ".y.."],
			["....", "....", "....", "....", "...."],
		],
	},
	// a speech bubble
	chat: {
		top: 0,
		frames: [
			[".www", ".dww", ".www", ".w.."],
			[".www", ".wdw", ".www", ".w.."],
			[".www", ".wwd", ".www", ".w.."],
			["....", "....", "....", "...."],
		],
	},
	// a cog
	work: {
		top: 3,
		frames: [
			[".g.g", "..g.", ".g.g", "...."],
			["..g.", ".ggg", "..g.", "...."],
			[".g.g", "..g.", ".g.g", "...."],
			["..g.", ".ggg", "..g.", "...."],
		],
	},
	// a Z that floats up
	idle: {
		top: 0,
		frames: [
			["....", "cccc", "..c.", ".c..", "cccc"],
			["cccc", "..c.", ".c..", "cccc"],
		],
	},
	// a star
	done: {
		top: 0,
		frames: [
			["..y.", ".yyy", "..y.", "...."],
			[".y.y", "..y.", ".y.y", "...."],
		],
	},
	failed: { top: 0, frames: [[".r.r", "..r.", ".r.r"]] },
	killed: { top: 0, frames: [[".ggg", ".ggg", ".ggg"]] },
};

const VERBS: Record<Mood, string[]> = {
	think: ["pondering", "daydreaming", "brewing"],
	read: ["reading", "bookworming", "skimming"],
	search: ["sniffing", "digging", "hunting"],
	write: ["scribbling", "typing", "doodling"],
	run: ["hammering", "crunching", "tinkering"],
	web: ["surfing", "exploring", "sailing"],
	mcp: ["zapping", "plugged in", "buzzing"],
	chat: ["chatting", "gossiping", "plotting"],
	work: ["working", "juggling", "cooking"],
	idle: ["snoozing"],
	done: ["done!"],
	failed: ["failed"],
	killed: ["stopped"],
};

const TOOL_MOOD: Record<string, Mood> = {
	Read: "read",
	LSP: "read",
	Skill: "read",
	Grep: "search",
	Glob: "search",
	ToolSearch: "search",
	Edit: "write",
	Write: "write",
	NotebookEdit: "write",
	Bash: "run",
	Monitor: "run",
	WebSearch: "web",
	WebFetch: "web",
	Agent: "chat",
	SendMessage: "chat",
};

export const moodOf = (a: AgentRow): Mood =>
	a.status !== "running"
		? a.status
		: a.tool === undefined
			? "think"
			: a.tool.startsWith("mcp__")
				? "mcp"
				: (TOOL_MOOD[a.tool] ?? "work");

export const isMoving = (mood: Mood) =>
	mood !== "idle" && mood !== "done" && mood !== "failed" && mood !== "killed";

const at = <T>(list: T[], i: number) => list[i % list.length] as T;

// each critter's steps begin elsewhere, so a row of them does not march
const phase = (look: number, t: number) => Math.floor(t / FRAME_MS) + look * 3;

export const verbOf = (mood: Mood, look: number, t: number) => {
	const verb = at(VERBS[mood], Math.floor(t / VERB_MS) + look);
	return isMoving(mood)
		? `${verb}${".".repeat(1 + (phase(look, t) % 3)).padEnd(3)}`
		: verb;
};

const idHash = (id: string) =>
	[...id].reduce((h, ch) => (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0, 7);

type Look = Pick<AgentRow, "id" | "look">;

// The look an agent gets: the critter its id points at, or the next that fewer
// agents of the list have, in the first color none of those wears.
export const lookFor = (id: string, list: Look[]) => {
	const from = idHash(id) % CRITTERS.length;
	// the main agent's lion is no critter of theirs, though it counts as one
	const taken = list.map(lookOf).filter((look) => look !== MAIN_LOOK);
	const sharing = (critter: number) =>
		taken.filter((look) => look % CRITTERS.length === critter).length;
	const critter = CRITTERS.map((_, i) => (from + i) % CRITTERS.length).reduce(
		(best, next) => (sharing(next) < sharing(best) ? next : best),
	);
	for (let look = critter; look < LOOKS; look += CRITTERS.length) {
		if (!taken.includes(look)) {
			return look;
		}
	}
	return critter;
};

// a row stored before agents had critters names none
export const lookOf = (a: Look) => a.look ?? idHash(a.id) % CRITTERS.length;

export const critterOf = (look: number) => {
	if (look === MAIN_LOOK) {
		return LION;
	}
	const critter = at(CRITTERS, look);
	const coat = Math.floor(look / CRITTERS.length) % COATS;
	return { ...critter, color: critter.coats[coat - 1] ?? critter.color };
};

// two colors mixed, `part` of the second
const mix = (from: string, to: string, part: number) => {
	const [a, b] = [rgb(from), rgb(to)];
	const share = Math.min(1, Math.max(0, part));
	const mixed = [16, 8, 0].reduce((sum, bits) => {
		const x = (a >> bits) & 255;
		const y = (b >> bits) & 255;
		return sum | (Math.round(x + (y - x) * share) << bits);
	}, 0);
	return `#${mixed.toString(16).padStart(6, "0")}`;
};

// steps in a breath of the halo
const BREATH = 2000 / FRAME_MS;

// how strong the halo is: it breathes at work and stays at its dimmest at rest,
// when the pane is drawn too seldom for a breath
const glowAt = (mood: Mood, t: number) => {
	const breath = (Math.floor(t / FRAME_MS) / BREATH) * 2 * Math.PI;
	return isMoving(mood) ? 0.95 - 0.4 * Math.cos(breath) : 0.55;
};

// The halo's color at a pixel, gold fading into the pane's fill away from the
// lion, or undefined past its rim, which leaves the corners out.
const haloAt = (x: number, y: number, glow: number) => {
	const far = Math.hypot((x - 4.25) / 6.4, (y - 3.5) / 4.6);
	if (far >= 1) {
		return undefined;
	}
	return mix(C.bg, GOLD, (1 - far) * glow);
};

const inkOf = (letter: string) => {
	const paint = INK[letter];
	return paint === undefined ? undefined : colorOf(paint);
};

// The sprite's pixels at t, each a color or undefined for the pane's own.
export const spritePixels = (look: number, mood: Mood, t: number) => {
	const critter = critterOf(look);
	const step = phase(look, t);
	const isMove = isMoving(mood);
	// at work it hops, a pixel up every other step
	const top = isMove && step % 2 === 1 ? 0 : 1;
	const isShut = mood === "idle" || (isMove && step % 14 === 0);
	const body = mood === "killed" ? C.surface2 : critter.color;
	// a shut eye is its lid: the body's own color, darker
	const lid = mix(body, EYE, 0.4);
	const grid = Array.from({ length: PIXEL_ROWS }, () =>
		new Array<string | undefined>(SPRITE_COLUMNS).fill(undefined),
	);
	const paint = (rows: string[], x: number, y: number) => {
		for (const [r, row] of rows.entries()) {
			for (const [c, ink] of [...row].entries()) {
				const line = grid[y + r];
				if (ink !== "." && line !== undefined && x + c < SPRITE_COLUMNS) {
					line[x + c] =
						ink === "b" || (ink === "s" && isShut)
							? body
							: ink === "e" && isShut
								? lid
								: inkOf(ink);
				}
			}
		}
	};
	paint([...critter.body, critter.legs[isMove ? step % 2 : 0] ?? ""], 0, top);
	const prop = PROPS[mood];
	// at rest the pane is drawn once a second at most
	const frame = isMove ? step : Math.floor(t / 1000) + look;
	paint(at(prop.frames, frame), SPRITE_COLUMNS - 4, prop.top);
	if (look !== MAIN_LOOK) {
		return grid;
	}
	const glow = glowAt(mood, t);
	return grid.map((line, y) =>
		line.map((color, x) => color ?? haloAt(x, y, glow)),
	);
};

export type SpriteRun = { text: string; color?: string; back?: string };

// The pixels as rows of half blocks, cells painted alike joined in one run.
export const spriteRows = (look: number, mood: Mood, t: number) => {
	const grid = spritePixels(look, mood, t);
	return Array.from({ length: SPRITE_ROWS }, (_, r) => {
		const runs: SpriteRun[] = [];
		for (let c = 0; c < SPRITE_COLUMNS; c++) {
			const up = grid[r * 2]?.[c];
			const down = grid[r * 2 + 1]?.[c];
			const cell: SpriteRun =
				up === undefined && down === undefined
					? { text: " " }
					: up === down
						? { text: "█", color: up }
						: up === undefined
							? { text: "▄", color: down }
							: {
									text: "▀",
									color: up,
									...(down === undefined ? {} : { back: down }),
								};
			const last = runs.at(-1);
			if (
				last?.text.endsWith(cell.text) &&
				last.color === cell.color &&
				last.back === cell.back
			) {
				last.text += cell.text;
			} else {
				runs.push(cell);
			}
		}
		return runs;
	});
};
