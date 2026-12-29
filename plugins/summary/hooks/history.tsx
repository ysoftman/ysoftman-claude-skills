import type { Elements, RenderInput } from "claude-code";
import type { BackgroundTask, CommandRun } from "../types";
import { cells, elapsed, uptime, wrap } from "./format";
import { C, SHOWN, SPINNER } from "./theme";

// commands kept, and the rows the box shows of them
export const HISTORY_MAX = 10;
export const HISTORY_ROWS = 5;

export const MARK: Record<
	Exclude<NonNullable<CommandRun["result"]>, "bg">,
	{ icon: string; color: string }
> = {
	ok: { icon: "✓", color: C.green },
	failed: { icon: "✗", color: C.red },
	denied: { icon: "■", color: C.overlay },
};

// a background shell that ended; while it runs its row is above the list,
// with the background work
const BG_OVER = { icon: "○", color: C.overlay };

// The commands the list holds: one whose shell still runs is drawn above the
// list, as the background work it left, and takes no row of the list.
export const listed = (
	commands: CommandRun[],
	background: BackgroundTask[],
) => {
	const running = new Set(background.map((b) => b.id));
	return commands.filter((c) => c.shell === undefined || !running.has(c.shell));
};

// The rows background work takes above the list: SHOWN tasks at most, each
// with its output line when it has one, then a line for the rest.
export const pinnedRows = (background: BackgroundTask[]) =>
	background
		.slice(0, SHOWN)
		.reduce((n, b) => n + (b.last === undefined ? 1 : 2), 0) +
	(background.length > SHOWN ? 1 : 0);

// s cut to `room` terminal cells, a wide character taking two
export const fit = (s: string, room: number) => {
	if (cells(s) <= room) {
		return s;
	}
	let out = "";
	// the ellipsis
	let used = 1;
	for (const ch of s) {
		used += cells(ch);
		if (used > room) {
			break;
		}
		out += ch;
	}
	return `${out}…`;
};

// a list's first shown row, 0..count - rows
export const clampScroll = (offset: number, count: number, rows: number) =>
	Math.max(0, Math.min(offset, count - rows));

// the list's first shown command, 0..count - HISTORY_ROWS
export const clampHistory = (offset: number, count: number) =>
	clampScroll(offset, count, HISTORY_ROWS);

export type SectionTitleValues = {
	els: Elements[RenderInput<"Pane">["surface"]];
	title: string;
	// the section's color: its title's and its rule's
	color: string;
	// what the row says after the title, dim
	note?: string;
	// the cells the row has
	room: number;
	// what the row ends with after the rule, `endCells` wide
	end?: JSX.Element;
	endCells?: number;
};

// the cells a rule takes at least: fewer read as a stray mark
const RULE_MIN = 3;

// the cells a title's row has for its note, beside the rule and what ends the
// row, each with a gap before it
export const noteRoom = (title: string, room: number, endCells = 0) =>
	room - cells(title) - 1 - (endCells > 0 ? endCells + 1 : 0) - RULE_MIN;

// The note `parts` make: the first, then as many of the rest, in order, as
// `room` cells hold.
export const noteOf = ([first = "", ...rest]: string[], room: number) => {
	let note = `  ${first}`;
	for (const part of rest) {
		const longer = `${note} · ${part}`;
		if (cells(longer) > room) {
			break;
		}
		note = longer;
	}
	return note;
};

// A section's first row: its title, then a rule in the section's color to the
// row's end. The rule and the blank row each section leaves under it part it
// from the one before: a frame around the section took a row more, and a cell
// more off each side. A note that leaves the rule no room goes under the
// title, on rows of its own, so every section keeps its rule.
const isNoteUnder = (note: string, title: string, room: number, end: number) =>
	note !== "" && cells(note) > noteRoom(title, room, end);

// the rows a section's title takes, its note wrapped under it or not
export const titleRows = (
	title: string,
	note: string,
	room: number,
	endCells = 0,
) =>
	isNoteUnder(note, title, room, endCells)
		? 1 + wrap(note.trimStart(), room).length
		: 1;

export const sectionTitle = ({
	els,
	title,
	color,
	note = "",
	room,
	end,
	endCells = 0,
}: SectionTitleValues) => {
	const { Box, Text } = els;
	const noted = noteRoom(title, room, end === undefined ? 0 : endCells);
	const free = noted + RULE_MIN;
	const isUnder = isNoteUnder(
		note,
		title,
		room,
		end === undefined ? 0 : endCells,
	);
	const line = isUnder ? free : free - cells(note);
	const row = (
		<Box gap={1}>
			<Text>
				<Text bold color={color}>
					{title}
				</Text>
				{note !== "" && !isUnder && <Text color={C.overlay}>{note}</Text>}
			</Text>
			{line > 0 && <Text color={color}>{"─".repeat(line)}</Text>}
			{end}
		</Box>
	);
	return isUnder ? (
		<Box flexDirection="column">
			{row}
			{wrap(note.trimStart(), room).map((text) => (
				<Text color={C.overlay}>{text}</Text>
			))}
		</Box>
	) : (
		row
	);
};

export type ScrollTitleValues = {
	els: Elements[RenderInput<"Pane">["surface"]];
	title: string;
	color: string;
	// the cells the row has
	room: number;
	// the first shown row, already clamped
	at: number;
	rows: number;
	count: number;
	onScroll: (by: number) => unknown;
	// the ▲/▼ buttons' keys are `${keyPrefix}-up` and `${keyPrefix}-down`
	keyPrefix: string;
	// what the title says after its count, those that fit its row
	notes?: string[];
};

// ▲, a gap, ▼
export const ARROWS = 3;

// A section's title with its count, and ▲/▼ once the list holds more than it
// shows.
// the ▲ and ▼ a title ends with, ARROWS cells wide
export const arrows = ({
	els,
	at,
	rows,
	count,
	onScroll,
	keyPrefix,
}: Pick<
	ScrollTitleValues,
	"els" | "at" | "rows" | "count" | "onScroll" | "keyPrefix"
>) => {
	const { Box, Button } = els;
	return (
		<Box gap={1}>
			<Button
				plain
				key={`${keyPrefix}-up`}
				dimColor={at === 0}
				onPress={() => onScroll(-1)}
			>
				▲
			</Button>
			<Button
				plain
				key={`${keyPrefix}-down`}
				// past it when the last of the agents' lines is short
				dimColor={at >= count - rows}
				onPress={() => onScroll(1)}
			>
				▼
			</Button>
		</Box>
	);
};

export const scrollTitle = ({
	els,
	title,
	color,
	room,
	at,
	rows,
	count,
	onScroll,
	keyPrefix,
	notes = [],
}: ScrollTitleValues) => {
	const canScroll = count > rows;
	const place = canScroll
		? `${at + 1}-${at + Math.min(rows, count - at)}/${count}`
		: `${count}`;
	return sectionTitle({
		els,
		title,
		color,
		room,
		note:
			count === 0
				? ""
				: noteOf(
						[place, ...notes],
						noteRoom(title, room, canScroll ? ARROWS : 0),
					),
		...(canScroll
			? {
					endCells: ARROWS,
					end: arrows({ els, at, rows, count, onScroll, keyPrefix }),
				}
			: {}),
	});
};

export type HistoryValues = {
	els: Elements[RenderInput<"Pane">["surface"]];
	t: number;
	width: number;
	commands: CommandRun[];
	// the tasks still running in the background, the longest known first
	background: BackgroundTask[];
	offset: number;
	onScroll: (by: number) => unknown;
};

// Newest first, always min(count, HISTORY_ROWS) list rows so the rows under
// it stay put; ▲/▼ for a surface whose wheel does not reach the pane. The
// background work that runs stays above the list, out of its ten commands and
// its scrolling, so no later command pushes it out.
export const historyBox = ({
	els,
	t,
	width,
	commands,
	background,
	offset,
	onScroll,
}: HistoryValues) => {
	const { Box, Text } = els;
	const list = listed(commands, background);
	const at = clampHistory(offset, list.length);
	const shown = list.slice(at, at + HISTORY_ROWS);
	const pinned = background.slice(0, SHOWN);
	const more = background.length - pinned.length;
	// cells inside the section's padding
	const inner = width - 2;
	const spin = SPINNER[Math.floor(t / 100) % SPINNER.length];

	return (
		<Box flexDirection="column" marginBottom={1} paddingX={1}>
			{scrollTitle({
				els,
				title: "commands",
				color: C.teal,
				room: inner,
				at,
				rows: HISTORY_ROWS,
				count: list.length,
				onScroll,
				keyPrefix: "history",
			})}
			{pinned.map((b) => {
				const took = b.startedAt === undefined ? "" : uptime(t - b.startedAt);
				const by = b.agent === undefined ? "" : ` @${b.agent}`;
				// the mark, the gap before bg, and the time after it: the
				// description gives way, they do not
				const room = Math.max(
					1,
					inner - 2 - cells(by) - 4 - (took === "" ? 0 : 1 + cells(took)),
				);
				return (
					<Box flexDirection="column">
						<Text wrap="truncate-end">
							<Text color={C.peach}>{spin}</Text>{" "}
							<Text color={C.text}>{fit(b.description ?? b.label, room)}</Text>
							{by !== "" && <Text color={C.overlay}>{by}</Text>}
							<Text color={C.yellow}>{"  bg"}</Text>
							{took !== "" && <Text color={C.overlay}>{` ${took}`}</Text>}
						</Text>
						{b.last !== undefined && (
							<Box paddingLeft={2}>
								<Text wrap="truncate-end" color={C.overlay}>
									{fit(b.last, inner - 2)}
								</Text>
							</Box>
						)}
					</Box>
				);
			})}
			{more > 0 && <Text color={C.overlay}>{`+${more} more bg`}</Text>}
			{list.length === 0 && background.length === 0 && (
				<Text color={C.overlay}>no command yet</Text>
			)}
			{shown.map((c) => {
				// no mark while it runs: the command itself, or a shell it left
				// that the background work above does not hold yet
				const mark =
					c.result === undefined || (c.result === "bg" && c.shell !== undefined)
						? undefined
						: c.result === "bg"
							? BG_OVER
							: MARK[c.result];
				const took =
					c.result === "bg" ? "bg" : elapsed((c.endedAt ?? t) - c.startedAt);
				const by = c.agent === undefined ? "" : ` @${c.agent}`;
				// the mark and the gap before the time
				const room = Math.max(1, inner - 2 - 2 - cells(took) - cells(by));
				return (
					<Text wrap="truncate-end">
						{mark === undefined ? (
							<Text color={C.peach}>{spin}</Text>
						) : (
							<Text color={mark.color}>{mark.icon}</Text>
						)}{" "}
						<Text
							color={mark === undefined ? C.text : C.subtext}
							dimColor={c.result === "denied" || mark === BG_OVER}
						>
							{fit(c.command, room)}
						</Text>
						{by !== "" && <Text color={C.overlay}>{by}</Text>}
						<Text color={C.overlay}>{`  ${took}`}</Text>
					</Text>
				);
			})}
		</Box>
	);
};
