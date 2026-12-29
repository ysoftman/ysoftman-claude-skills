import type { ModelUsage } from "claude-code";
import type { RtkCommand, RtkGain } from "../types";

export const totalTokens = (u: ModelUsage) =>
	u.input_tokens +
	u.output_tokens +
	u.cache_read_input_tokens +
	u.cache_creation_input_tokens;

// what a turn took in and wrote, leaving out what the prompt cache served
export const newTokens = (u: ModelUsage) =>
	u.input_tokens + u.output_tokens + u.cache_creation_input_tokens;

export const LABEL_MAX = 20;

export const elapsed = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return s < 60
		? `${s}s`
		: `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
};

export const clip = (s: string) =>
	s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s;

export const cut = (s: string, n: number) =>
	s.length > n ? `${s.slice(0, n - 1)}…` : s;

export const firstLine = (answer: string) =>
	cut(
		answer
			.split("\n")
			.map((l) =>
				l
					.replace(/^[#>*\-\s]+/, "")
					.replace(/[*`]/g, "")
					.trim(),
			)
			.find((l) => l !== "") ?? "done",
		60,
	);

export const ago = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	return s < 60
		? `${s}s`
		: s < 3600
			? `${Math.floor(s / 60)}m`
			: `${Math.floor(s / 3600)}h`;
};

// how long a task has run: it may run for hours and is redrawn seldom, so
// seconds only in its first minute
export const uptime = (ms: number) => {
	const s = Math.max(0, Math.round(ms / 1000));
	const m = Math.floor(s / 60);
	return s < 60
		? `${s}s`
		: m < 60
			? `${m}m`
			: `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
};

// what a terminal reads as a color or a cursor move, not as text
const ESCAPE =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences begin with the control character ESC
	/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[ -/]*[0-Z\\-~])/g;

// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters themselves are what goes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

// What the engine refuses in a text child: every control character but the
// tab and the line ends (2.1.356). One of them and it draws nothing of the
// pane, the rows that hold none included.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters themselves are what goes
const REFUSED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

// Text from outside (a commit subject, a command, a model's answer) as the
// engine draws it: an escape sequence goes whole, then the control characters.
export const plain = (s: string) => s.replace(ESCAPE, "").replace(REFUSED, "");

// A render tree with every text child plain. A node nothing was taken from
// stays the same object.
export const plainTree = <T>(node: T): T => {
	if (typeof node === "string") {
		return plain(node) as T;
	}
	if (Array.isArray(node)) {
		const items = node.map(plainTree);
		return (items.some((item, i) => item !== node[i]) ? items : node) as T;
	}
	if (node === null || typeof node !== "object") {
		return node;
	}
	const { children } = node as { children?: unknown };
	if (!Array.isArray(children)) {
		return node;
	}
	const kept = plainTree(children);
	return kept === children ? node : { ...node, children: kept };
};

// The last line of a command's output that shows something: escape sequences
// off, and of a line redrawn in place (\r, a progress bar) what stands last.
export const lastLine = (output: string) => {
	for (const row of output.split("\n").reverse()) {
		const shown = row
			.split("\r")
			.map((part) =>
				part
					.replace(ESCAPE, "")
					.replace(/\t/g, " ")
					.replace(CONTROL, "")
					// a range of bytes can begin inside a character
					.replace(/^\ufffd+/, "")
					.trim(),
			)
			.findLast((part) => part !== "");
		if (shown !== undefined) {
			return cut(shown, 200);
		}
	}
	return undefined;
};

// The line the engine closes a task's output with once the task is over,
// after a blank line: "[exited with code N]", or "[killed]" for one stopped.
const CLOSING = /^\[(?:exited with code (-?\d+)|killed)\]$/;

export type OutputEnd = {
	last?: string;
	status?: "completed" | "failed" | "killed";
};

// What the end of a task's output says: its last line that shows something,
// the engine's closing line left out, and once that line is there how the
// task ended: completed (exit code 0), failed (any other code) or killed.
export const outputEnd = (output: string): OutputEnd => {
	const rows = output.split("\n");
	while (rows.length > 0 && (rows.at(-1) ?? "").trim() === "") {
		rows.pop();
	}
	const closing = CLOSING.exec((rows.at(-1) ?? "").trim());
	const last = lastLine(
		closing === null ? output : rows.slice(0, -1).join("\n"),
	);
	const status =
		closing === null
			? undefined
			: closing[1] === undefined
				? "killed"
				: Number(closing[1]) === 0
					? "completed"
					: "failed";
	return {
		...(last === undefined ? {} : { last }),
		...(status === undefined ? {} : { status }),
	};
};

type Over = NonNullable<OutputEnd["status"]>;

const OVER: readonly string[] = ["completed", "failed", "killed"];

const isOver = (s: string | undefined): s is Over =>
	s !== undefined && OVER.includes(s);

// The tasks a notification's text says are over, each by its id with how it
// ended; one <task-notification> block a task, and a text may hold several.
// Any other word in <status> says nothing of an end.
export const notifiedEnds = (text: string): [string, Over][] =>
	[
		...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g),
	].flatMap(([, body = ""]) => {
		const id = /<task-id>\s*([^<]*?)\s*<\/task-id>/.exec(body)?.[1];
		const status = /<status>\s*([^<]*?)\s*<\/status>/.exec(body)?.[1];
		return id !== undefined && id !== "" && isOver(status)
			? [[id, status] as [string, Over]]
			: [];
	});

export const kilo = (n: number) =>
	n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`;

// characters a terminal draws two cells wide: Hangul, CJK, emoji
const WIDE =
	/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60\u{1f300}-\u{1faff}]/gu;

// the cells a line takes on a terminal
export const cells = (s: string) => s.replace(WIDE, "  ").length;

// s in lines of at most w cells: broken at spaces, a word wider than a line
// cut by cells; one line at least
export const wrap = (s: string, w: number) => {
	const width = Math.max(1, w);
	const lines: string[] = [];
	let line = "";
	for (const word of s.split(" ").filter((x) => x !== "")) {
		const joined = line === "" ? word : `${line} ${word}`;
		if (cells(joined) <= width) {
			line = joined;
			continue;
		}
		if (line !== "") {
			lines.push(line);
		}
		line = "";
		for (const ch of word) {
			if (line !== "" && cells(line + ch) > width) {
				lines.push(line);
				line = "";
			}
			line += ch;
		}
	}
	return [...lines, line];
};

export const short = (model: string) => model.replace(/^.*claude-/, "");

// mcp__<server>__<tool> as [server, tool], plugin_ and claude_ai_ prefixes off
export const mcpName = (name: string): [string, string] | undefined => {
	const m = /^mcp__(.+?)__(.+)$/.exec(name);
	return m?.[1] === undefined || m[2] === undefined
		? undefined
		: [
				m[1]
					.replace(/^claude_ai_/, "")
					.replace(/^plugin_(.+)_\1$/, "$1")
					.replace(/^plugin_/, ""),
				m[2],
			];
};

// `rtk gain -f json` as its summary's savings; undefined when it is not that
export const rtkGain = (stdout: string): RtkGain | undefined => {
	try {
		const s = (JSON.parse(stdout) as { summary?: Record<string, unknown> })
			.summary;
		const saved = s?.total_saved;
		const pct = s?.avg_savings_pct;
		const commands = s?.total_commands;
		return typeof saved === "number" &&
			typeof pct === "number" &&
			typeof commands === "number"
			? { saved, pct, commands }
			: undefined;
	} catch {
		return undefined;
	}
};

// A row of the "By Command" table: rank, command, count, saved, share, time and
// a bar. A command holds spaces, so the columns after it are what is matched.
const BY_COMMAND =
	/^\s*\d+\.\s+(\S.*?)\s+(\d+)\s+(\d[\d.]*[KMBT]?)\s+(\d[\d.]*)%\s+\S+(?:\s+\S+)?\s*$/;

// The commands `rtk gain --text` lists, which neither its JSON nor its CSV
// holds; none when it is not that.
export const rtkCommands = (stdout: string): RtkCommand[] =>
	stdout
		.replace(ESCAPE, "")
		.split("\n")
		.flatMap((row) => {
			const [, name, count, saved, pct] = BY_COMMAND.exec(row) ?? [];
			return name === undefined || saved === undefined
				? []
				: [
						{
							// rtk's own filters are listed as rtk:toml
							name: name.replace(/^rtk[ :]/, "").replace(/\s+/g, " "),
							saved,
							pct: Number(pct),
							count: Number(count),
						},
					];
		});

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

// 135.8M as the number it stands for
export const tokensOf = (s: string) =>
	Number.parseFloat(s) * (UNITS[s.at(-1) ?? ""] ?? 1);

const EIGHTHS = "▏▎▍▌▋▊▉";

// A bar over `share` (0..1) of `width` cells, its end drawn to an eighth of
// one, so that small shares differ; one above 0 always shows.
export const bar = (share: number, width: number) => {
	const n =
		share > 0
			? Math.min(width * 8, Math.max(1, Math.round(share * width * 8)))
			: 0;
	return "█".repeat(Math.floor(n / 8)) + (EIGHTHS[(n % 8) - 1] ?? "");
};
