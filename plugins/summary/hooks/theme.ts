import type { PullRequest, SkillRun } from "../types";

export const PANE = "summary";

// rows each box lists at most, so the pane fits a terminal's height
export const SHOWN = 3;
export const RECENT_SHOWN = 5;
// finished work, commits and skill runs kept to scroll back to
export const KEPT = 10;

export const SPARK = "▁▂▃▄▅▆▇█";
// rows the bars of the turns stand on
export const SPARK_ROWS = 3;

// the pane's fill, which the theme sets: themes/summary-dark.json paints it
// as composerSidebarBackground. The rain can't read the theme and paints
// this under every cell, so keep the two the same
export const PANE_BG = "#11111b";

export const C = {
	text: "#cdd6f4",
	subtext: "#bac2de",
	overlay: "#9399b2",
	surface2: "#585b70",
	surface1: "#45475a",
	surface0: "#313244",
	mauve: "#cba6f7",
	pink: "#f5c2e7",
	lavender: "#b4befe",
	blue: "#89b4fa",
	sky: "#89dceb",
	teal: "#94e2d5",
	green: "#a6e3a1",
	yellow: "#f9e2af",
	peach: "#fab387",
	red: "#f38ba8",
};

export const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

export const GLOW = [
	C.mauve,
	C.pink,
	C.lavender,
	C.blue,
	C.sky,
	C.blue,
	C.lavender,
	C.pink,
];

// head first; a drop's trail always ends on the last color
export const rgb = (hex: string) => Number.parseInt(hex.slice(1), 16);

export const RUN: Record<
	NonNullable<SkillRun["result"]>,
	{ icon: string; color: string }
> = {
	done: { icon: "✓", color: C.green },
	failed: { icon: "✗", color: C.red },
	aborted: { icon: "■", color: C.overlay },
};

export const REVIEW: Record<
	PullRequest["review"],
	{ text: string; color: string }
> = {
	approved: { text: "✅ approved", color: C.green },
	changes: { text: "❌ changes requested", color: C.red },
	pending: { text: "👀 review required", color: C.yellow },
};

export const CHECKS: Record<
	NonNullable<PullRequest["ci"]>,
	{ text: string; color: string }
> = {
	success: { text: "CI ✔", color: C.green },
	failure: { text: "CI ✗ failed", color: C.red },
	pending: { text: "CI ⋯ running", color: C.yellow },
};

// the model families by size, each in a color of its own
const MODELS: Record<string, string> = {
	fable: C.mauve,
	opus: C.peach,
	sonnet: C.blue,
	haiku: C.teal,
};

export const familyOf = (model: string) => model.split("-")[0] ?? "";

export const modelColor = (model: string) => MODELS[familyOf(model)] ?? C.blue;

// biggest first, those not known last
export const byFamily = (a: string, b: string) => {
	const rank = (family: string) => {
		const at = Object.keys(MODELS).indexOf(family);
		return at < 0 ? Number.POSITIVE_INFINITY : at;
	};
	return rank(a) === rank(b) ? a.localeCompare(b) : rank(a) - rank(b);
};
