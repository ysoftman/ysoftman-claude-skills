import type { PullRequest, SkillRun } from "../types";
import {
	DEFAULT_THEME,
	type Palette,
	THEMES,
	type ThemeName,
} from "./palettes";

export const PANE = "summary";

// rows each box lists at most, so the pane fits a terminal's height
export const SHOWN = 3;
export const RECENT_SHOWN = 5;
// finished work, commits and skill runs kept to scroll back to
export const KEPT = 10;

export const SPARK = "▁▂▃▄▅▆▇█";
// rows the bars of the turns stand on
export const SPARK_ROWS = 3;

export type ColorName = keyof Palette;

// The colors drawn now: the theme's, which wear() copies in. C.bg is the
// pane's fill, which the pane asks for as it opens and the rain paints under
// every cell. Read a color as it is drawn: one copied into a table as the file
// loads would stay the default theme's.
export const C: Palette = { ...THEMES[DEFAULT_THEME].colors };

let worn: ThemeName = DEFAULT_THEME;

export const wear = (name: ThemeName) => {
	if (name !== worn) {
		Object.assign(C, THEMES[name].colors);
		worn = name;
	}
};

// a color by the name the theme has for it, or one that stays in every theme
export type Paint = ColorName | `#${string}`;

export const colorOf = (paint: Paint) =>
	paint.startsWith("#") ? paint : C[paint as ColorName];

// a table's row, its color read as it is asked for, so it follows the theme
export const tinted = <T extends object>(row: T, paint: Paint) => ({
	...row,
	get color() {
		return colorOf(paint);
	},
});

export const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

export const GLOW: ColorName[] = [
	"mauve",
	"pink",
	"lavender",
	"blue",
	"sky",
	"blue",
	"lavender",
	"pink",
];

export const rgb = (hex: string) => Number.parseInt(hex.slice(1), 16);

export const RUN: Record<
	NonNullable<SkillRun["result"]>,
	{ icon: string; color: string }
> = {
	done: tinted({ icon: "✓" }, "green"),
	failed: tinted({ icon: "✗" }, "red"),
	aborted: tinted({ icon: "■" }, "overlay"),
};

export const REVIEW: Record<
	PullRequest["review"],
	{ text: string; color: string }
> = {
	approved: tinted({ text: "✅ approved" }, "green"),
	changes: tinted({ text: "❌ changes requested" }, "red"),
	pending: tinted({ text: "👀 review required" }, "yellow"),
};

export const CHECKS: Record<
	NonNullable<PullRequest["ci"]>,
	{ text: string; color: string }
> = {
	success: tinted({ text: "CI ✔" }, "green"),
	failure: tinted({ text: "CI ✗ failed" }, "red"),
	pending: tinted({ text: "CI ⋯ running" }, "yellow"),
};

// the model families by size, each in a color of its own
const MODELS: Record<string, ColorName> = {
	fable: "mauve",
	opus: "peach",
	sonnet: "blue",
	haiku: "teal",
};

export const familyOf = (model: string) => model.split("-")[0] ?? "";

export const modelColor = (model: string) =>
	C[MODELS[familyOf(model)] ?? "blue"];

// biggest first, those not known last
export const byFamily = (a: string, b: string) => {
	const rank = (family: string) => {
		const at = Object.keys(MODELS).indexOf(family);
		return at < 0 ? Number.POSITIVE_INFINITY : at;
	};
	return rank(a) === rank(b) ? a.localeCompare(b) : rank(a) - rank(b);
};
