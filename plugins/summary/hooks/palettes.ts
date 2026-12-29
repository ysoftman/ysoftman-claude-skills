// The colors a theme gives the pane: its fill, text from brightest to
// faintest, the surfaces behind keycaps and bars, and ten accents. The names
// are Catppuccin's, the first theme the pane had.
export type Palette = {
	bg: string;
	text: string;
	subtext: string;
	overlay: string;
	surface2: string;
	surface1: string;
	surface0: string;
	mauve: string;
	pink: string;
	lavender: string;
	blue: string;
	sky: string;
	teal: string;
	green: string;
	yellow: string;
	peach: string;
	red: string;
};

export type Theme = { title: string; colors: Palette };

// `/summary theme <name>` wears one. Each keeps the colors its theme publishes
// where it has one for the role; a role it lacks (a pink, a lavender) takes
// the nearest that fits, and faint text is lightened where it read poorly.
// matrix is the pane's own, made for the rain.
export const THEMES = {
	mocha: {
		title: "Catppuccin Mocha",
		colors: {
			bg: "#11111b",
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
		},
	},
	tokyo: {
		title: "Tokyo Night",
		colors: {
			bg: "#16161e",
			text: "#c0caf5",
			subtext: "#a9b1d6",
			overlay: "#8189b0",
			surface2: "#565f89",
			surface1: "#414868",
			surface0: "#292e42",
			mauve: "#bb9af7",
			pink: "#ff8fbd",
			lavender: "#9d7cd8",
			blue: "#7aa2f7",
			sky: "#7dcfff",
			teal: "#73daca",
			green: "#9ece6a",
			yellow: "#e0af68",
			peach: "#ff9e64",
			red: "#f7768e",
		},
	},
	rosepine: {
		title: "Rosé Pine",
		colors: {
			bg: "#191724",
			text: "#e0def4",
			subtext: "#c4c1dc",
			overlay: "#908caa",
			surface2: "#524f67",
			surface1: "#403d52",
			surface0: "#26233a",
			mauve: "#c4a7e7",
			pink: "#ebbcba",
			lavender: "#a8a3d6",
			blue: "#3e8fb0",
			sky: "#9ccfd8",
			teal: "#8ec9b9",
			green: "#95b1ac",
			yellow: "#f6c177",
			peach: "#ea9a97",
			red: "#eb6f92",
		},
	},
	dracula: {
		title: "Dracula",
		colors: {
			bg: "#21222c",
			text: "#f8f8f2",
			subtext: "#d9dad3",
			overlay: "#8f9bc8",
			surface2: "#6272a4",
			surface1: "#44475a",
			surface0: "#343746",
			mauve: "#bd93f9",
			pink: "#ff79c6",
			lavender: "#a5b2f9",
			blue: "#7aa7ff",
			sky: "#8be9fd",
			teal: "#5fe3c0",
			green: "#50fa7b",
			yellow: "#f1fa8c",
			peach: "#ffb86c",
			red: "#ff5555",
		},
	},
	nord: {
		title: "Nord",
		colors: {
			bg: "#2e3440",
			text: "#d8dee9",
			subtext: "#c2c9d6",
			overlay: "#9ba6ba",
			surface2: "#616e88",
			surface1: "#4c566a",
			surface0: "#3b4252",
			mauve: "#b48ead",
			pink: "#d3a4c4",
			lavender: "#a3b1d6",
			blue: "#81a1c1",
			sky: "#88c0d0",
			teal: "#8fbcbb",
			green: "#a3be8c",
			yellow: "#ebcb8b",
			peach: "#d08770",
			red: "#bf616a",
		},
	},
	kanagawa: {
		title: "Kanagawa",
		colors: {
			bg: "#16161d",
			text: "#dcd7ba",
			subtext: "#c8c093",
			overlay: "#a6a69c",
			surface2: "#54546d",
			surface1: "#363646",
			surface0: "#2a2a37",
			mauve: "#957fb8",
			pink: "#d27e99",
			lavender: "#9cabca",
			blue: "#7e9cd8",
			sky: "#7fb4ca",
			teal: "#7aa89f",
			green: "#98bb6c",
			yellow: "#e6c384",
			peach: "#ffa066",
			red: "#e46876",
		},
	},
	gruvbox: {
		title: "Gruvbox Dark",
		colors: {
			bg: "#1d2021",
			text: "#ebdbb2",
			subtext: "#d5c4a1",
			overlay: "#a89984",
			surface2: "#665c54",
			surface1: "#504945",
			surface0: "#3c3836",
			mauve: "#d3869b",
			pink: "#ea9aae",
			lavender: "#b7a6c9",
			blue: "#83a598",
			sky: "#8fbfc0",
			teal: "#8ec07c",
			green: "#b8bb26",
			yellow: "#fabd2f",
			peach: "#fe8019",
			red: "#fb4934",
		},
	},
	everforest: {
		title: "Everforest",
		colors: {
			bg: "#1e2326",
			text: "#d3c6aa",
			subtext: "#bfb69d",
			overlay: "#9da9a0",
			surface2: "#56635f",
			surface1: "#414b50",
			surface0: "#2e383c",
			mauve: "#d699b6",
			pink: "#e3a9c3",
			lavender: "#b5a8d4",
			blue: "#7fbbb3",
			sky: "#8cc8d0",
			teal: "#83c092",
			green: "#a7c080",
			yellow: "#dbbc7f",
			peach: "#e69875",
			red: "#e67e80",
		},
	},
	matrix: {
		title: "Matrix Neon",
		colors: {
			bg: "#070c09",
			text: "#c8f5d0",
			subtext: "#a5d6ae",
			overlay: "#76a580",
			surface2: "#3f5e46",
			surface1: "#2a4030",
			surface0: "#18261c",
			mauve: "#c29bff",
			pink: "#ff8fd0",
			lavender: "#9db4ff",
			blue: "#58a6ff",
			sky: "#5fd7e6",
			teal: "#3fe0b0",
			green: "#5dfc8a",
			yellow: "#e6f06a",
			peach: "#ffb454",
			red: "#ff5f6d",
		},
	},
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

export const DEFAULT_THEME: ThemeName = "mocha";

export const isTheme = (name: unknown): name is ThemeName =>
	typeof name === "string" && Object.hasOwn(THEMES, name);

// the theme a stored name stands for: the default for none, or one not known
export const themeOf = (name: unknown): ThemeName =>
	isTheme(name) ? name : DEFAULT_THEME;
