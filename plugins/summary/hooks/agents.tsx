import type { Elements, RenderInput } from "claude-code";
import type { AgentRow } from "../types";
import { cells, elapsed, mcpName } from "./format";
import {
	clampScroll,
	fit,
	noteOf,
	noteRoom,
	scrollTitle,
	sectionTitle,
} from "./history";
import {
	critterOf,
	isMoving,
	lookOf,
	MAIN_LOOK,
	moodOf,
	SPRITE_COLUMNS,
	SPRITE_ROWS,
	spriteRows,
	verbOf,
} from "./sprites";
import { end } from "./status";
import { C, modelColor, SHOWN } from "./theme";

// the cells between two cards, and between a sprite and its words
const CARD_GAP = 2;
const WORDS_GAP = 1;

// the words a card needs beside its sprite: fewer cells and the cards go one
// a row
const WORDS_MIN = 10;

export const cardColumns = (inner: number) =>
	Math.floor((inner - CARD_GAP) / 2) >= SPRITE_COLUMNS + WORDS_GAP + WORDS_MIN
		? 2
		: 1;

// The main agent, which no list of agents holds: always there, always the lion,
// which no other gets.
export const MAIN = { id: "main", look: MAIN_LOOK };

export type MainValues = {
	// when the turn in progress began, 0 between turns
	since: number;
	// how long the last turn took
	last: number;
	// the model's tag, its effort after a dot
	tag: string;
	// the last prompt's first line
	ask: string;
	// the tool the turn called last
	tool?: string;
};

// the main agent as a row of the agents: at rest, its last turn's time
export const mainRow = ({
	since,
	last,
	tag,
	ask,
	tool,
}: MainValues): AgentRow => ({
	...MAIN,
	label: "main",
	model: tag.split(" · ")[0] ?? "",
	description: ask,
	...(since > 0
		? {
				status: "running",
				startedAt: since,
				...(tool === undefined ? {} : { tool }),
			}
		: { status: "idle", startedAt: 0, endedAt: last }),
});

const rank = (a: AgentRow) =>
	a.id === MAIN.id
		? 0
		: a.status === "running"
			? 1
			: a.status === "idle"
				? 2
				: 3;

// The agents drawn, SHOWN lines of cards from line `at` on: in the order they
// began, or, once there are more than that, the main agent, then those at work
// and the ended last, so that the top is where the work is.
const shownAgents = (list: AgentRow[], inner: number, at: number) => {
	const perRow = cardColumns(inner);
	const lines = Math.ceil(list.length / perRow);
	const cards =
		lines > SHOWN ? [...list].sort((a, b) => rank(a) - rank(b)) : list;
	const first = clampScroll(at, lines, SHOWN) * perRow;
	return cards.slice(first, first + SHOWN * perRow);
};

// the rows the cards in view take, a blank one between two lines
export const cardRows = (list: AgentRow[], inner: number) => {
	const lines = Math.min(SHOWN, Math.ceil(list.length / cardColumns(inner)));
	return lines === 0 ? 0 : lines * SPRITE_ROWS + (lines - 1);
};

export type AgentsValues = {
	els: Elements[RenderInput<"Pane">["surface"]];
	t: number;
	// the cells inside the section's padding
	inner: number;
	list: AgentRow[];
	// the first line of cards shown
	offset: number;
	onScroll: (by: number) => unknown;
};

// A card an agent, two a row: its critter at what the agent does, and beside
// it the agent's label, its task, what it is up to and its time and model.
// ▲/▼ move them by the line, for a surface whose wheel does not reach the pane.
export const agentsBox = ({
	els,
	t,
	inner,
	list,
	offset,
	onScroll,
}: AgentsValues) => {
	const { Box, Text } = els;
	const perRow = cardColumns(inner);
	const width =
		perRow === 1 ? inner : Math.floor((inner - CARD_GAP * (perRow - 1)) / 2);
	const room = Math.max(1, width - SPRITE_COLUMNS - WORDS_GAP);
	const shown = shownAgents(list, inner, offset);
	const lines = Array.from(
		{ length: Math.ceil(shown.length / perRow) },
		(_, i) => shown.slice(i * perRow, (i + 1) * perRow),
	);
	const count = (status: AgentRow["status"]) =>
		list.filter((a) => a.status === status).length;
	// the last go first where the title's row is short, so failures stand early
	const counts = (
		[
			["running", count("running")],
			["failed", count("failed")],
			["idle", count("idle")],
			["done", count("done")],
			["stopped", count("killed")],
		] as const
	)
		.filter(([, n]) => n > 0)
		.map(([word, n]) => `${n} ${word}`);
	const title = { els, title: "agents", color: C.mauve, room: inner };
	const all = Math.ceil(list.length / perRow);

	const card = (a: AgentRow) => {
		const look = lookOf(a);
		const mood = moodOf(a);
		const isWorking = isMoving(mood);
		// the main agent's name stands out at rest too
		const isLit = isWorking || look === MAIN_LOOK;
		const { color } = critterOf(look);
		const verb = verbOf(mood, look, t);
		const tool =
			!isWorking || a.tool === undefined
				? ""
				: ` ${mcpName(a.tool)?.[0] ?? a.tool}`;
		// one that woke still has the endedAt of its rest
		const took = elapsed(end(a, t) - a.startedAt);
		// a description of several lines would push the card past its rows
		const task = a.description.replace(/\s+/g, " ").trim() || "…";
		// opus rather than half of opus-5-6
		const model =
			cells(`${took} ${a.model}`) <= room
				? a.model
				: (a.model.split("-")[0] ?? "");
		return (
			<Box width={width} height={SPRITE_ROWS} gap={WORDS_GAP}>
				<Box mono flexDirection="column" width={SPRITE_COLUMNS} flexShrink={0}>
					{spriteRows(look, mood, t).map((runs) => (
						<Text>
							{runs.map((r) => (
								<Text
									{...(r.color === undefined ? {} : { color: r.color })}
									{...(r.back === undefined ? {} : { backgroundColor: r.back })}
								>
									{r.text}
								</Text>
							))}
						</Text>
					))}
				</Box>
				<Box flexDirection="column" width={room}>
					{/* cut here for the ellipsis, and by the surface for a character it
					draws wider than cells counts, as ✅ */}
					<Text
						wrap="truncate-end"
						bold={isLit}
						color={isLit ? color : C.subtext}
					>
						{fit(a.label, room)}
					</Text>
					<Text wrap="truncate-end" color={C.subtext}>
						{fit(task, room)}
					</Text>
					<Text wrap="truncate-end">
						<Text
							color={
								isWorking
									? C.peach
									: mood === "done"
										? C.green
										: mood === "failed"
											? C.red
											: C.overlay
							}
						>
							{verb}
						</Text>
						{/* a tool's name whole or not at all */}
						{cells(verb + tool) <= room && (
							<Text color={C.overlay}>{tool}</Text>
						)}
					</Text>
					<Text wrap="truncate-end">
						<Text color={C.overlay}>{took}</Text>{" "}
						<Text color={modelColor(a.model)}>{model}</Text>
					</Text>
				</Box>
			</Box>
		);
	};

	return (
		<Box flexDirection="column" marginBottom={1} paddingX={1}>
			{/* the counts that do not fit are left out: under the title they would
			take a row of the few the pane has */}
			{all > SHOWN
				? scrollTitle({
						...title,
						at: clampScroll(offset, all, SHOWN) * perRow,
						rows: SHOWN * perRow,
						count: list.length,
						onScroll,
						keyPrefix: "agents",
						notes: counts,
					})
				: sectionTitle({
						...title,
						note: noteOf(counts, noteRoom(title.title, inner)),
					})}
			<Box flexDirection="column" rowGap={1}>
				{lines.map((row) => (
					<Box gap={CARD_GAP}>{row.map(card)}</Box>
				))}
			</Box>
		</Box>
	);
};
