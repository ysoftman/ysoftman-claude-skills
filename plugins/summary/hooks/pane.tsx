import type { Elements, RenderInput } from "claude-code";
import type {
	AgentRow,
	BackgroundTask,
	CommandRun,
	MainAgent,
	McpServer,
	PullRequest,
	RepoState,
	RtkCommand,
	RtkState,
	SessionCron,
	SkillRun,
	TurnMark,
	WorkItem,
} from "../types";
import { agentsBox, cardColumns, cardRows, mainRow } from "./agents";
import { hhmm, nextFire } from "./cron";
import {
	ago,
	bar,
	cells,
	elapsed,
	kilo,
	tokensOf,
	uptime,
	wrap,
} from "./format";
import {
	ARROWS,
	arrows,
	clampScroll,
	fit,
	HISTORY_ROWS,
	historyBox,
	listed,
	MARK,
	pinnedRows,
	scrollTitle,
	sectionTitle,
	titleRows,
} from "./history";
import { isMergeable } from "./pr";
import type { Rain } from "./rain";
import { RAIN, RAIN_ROWS, rainCells, rainMessage } from "./rain";
import { isBusy, isOpenRun } from "./status";
import {
	byFamily,
	C,
	CHECKS,
	familyOf,
	GLOW,
	modelColor,
	PANE,
	RECENT_SHOWN,
	REVIEW,
	RUN,
	SHOWN,
	SPARK,
	SPARK_ROWS,
	SPINNER,
} from "./theme";

// Everything the pane draws, read by register (only it may touch $).
export type PaneValues = {
	e: RenderInput<"Pane">;
	els: Elements[RenderInput<"Pane">["surface"]];
	t: number;
	root: string | undefined;
	rain: Rain;
	hint: string;
	tabKeys: string;
	hideKey: string;
	onToggle: () => unknown;
	list: AgentRow[];
	// what the main agent was asked last, and the tool its turn called last
	main: MainAgent;
	runs: SkillRun[];
	servers: McpServer[];
	gain: RtkState;
	work: WorkItem[];
	uncommitted: number;
	git: RepoState;
	pr: PullRequest | null;
	tag: string;
	since: number;
	// the tasks still running in the background
	background: BackgroundTask[];
	scheduled: SessionCron[];
	marks: TurnMark[];
	commands: CommandRun[];
	historyAt: number;
	onHistoryScroll: (by: number) => unknown;
	// how far each box is scrolled down
	scrolls: Partial<Record<ScrollBox, number>>;
	onBoxScroll: (box: ScrollBox, by: number) => unknown;
	// where their rows stand in the tree as drawn, for the wheel
	// and how many rows the tree has without the blank ones that fill the pane
	onAreas: (areas: Area[], drawnRows: number) => unknown;
	agentsAt: number;
	// by lines of `perRow` cards
	onAgentsScroll: (by: number, perRow: number) => unknown;
	// the agents' cards in the tree as drawn, for the wheel
	onCards: (cards: Cards) => unknown;
	// the commands list's first row in the tree as drawn, for the wheel
	onHistoryTop: (row: number) => unknown;
};

// the boxes of a list each, scrolled alike by their arrows and the wheel
export type ScrollBox = "crons" | "recents" | "git" | "skills" | "mcp" | "rtk";

// A box's rows in the tree: their first one, from the tree's top or its end,
// whichever the rows between are known to. The end leaves out the blank rows
// that fill the pane.
// `columns`: the first and the one past the last, where two boxes share rows.
export type Area = {
	box: ScrollBox;
	rows: number;
	columns?: [number, number];
} & ({ top: number } | { fromEnd: number });

// Where the agents' cards stand: their first row counted from the tree's end
// as an Area's, the rows they take and the cards a line has.
export type Cards = { fromEnd: number; rows: number; perRow: number };

// The cells between skills and mcp side by side, and the fewest each needs for
// that: a skill with its model and time.
const PAIR_GAP = 2;
const PAIR_MIN = 34;

// the fewest cells a cut tool name still says something in
const TOOL_MIN = 6;

// the bars of rtk's commands: their cells, and the fewest a narrow pane leaves
const BAR = 10;
const BAR_MIN = 3;

// the bigger the share saved, the louder the row
const impactOf = (pct: number) =>
	pct >= 50 ? C.green : pct >= 20 ? C.yellow : C.overlay;

const percent = (g: { pct: number }) => `${g.pct.toFixed(1)}%`;

// What rtk saved over every project and in this one, side by side in a row of
// `room` cells: where both do not fit, the word saved leaves it first, then the
// counts.
const rtkTotals = (gain: NonNullable<RtkState>, room: number) => {
	const by = (said: string, hasCount: boolean) =>
		(["all", "project"] as const).map((scope) => ({
			scope,
			pct: gain[scope].pct,
			saved: `${kilo(gain[scope].saved)}${said}`,
			share: percent(gain[scope]),
			count: hasCount ? `×${gain[scope].commands}` : "",
		}));
	const isIn = (totals: ReturnType<typeof by>) =>
		cells(
			totals
				.map((t) =>
					[t.scope, t.saved, t.share, t.count].filter(Boolean).join(" "),
				)
				.join("  "),
		) <= room;
	return [by(" saved", true), by("", true)].find(isIn) ?? by("", false);
};

// The cells each column of rtk's commands takes in rows of `room`, 0 for one
// left out. The names matter most: the counts go first, then the shares, then
// the bars get shorter, and only then are the names cut. By the whole list, so
// no column moves as it scrolls.
const rtkColumns = (commands: RtkCommand[], room: number) => {
	const widest = (cell: (c: RtkCommand) => string) =>
		Math.max(0, ...commands.map((c) => cells(cell(c))));
	const name = widest((c) => c.name);
	const saved = widest((c) => c.saved);
	// what the names and the bars share, a gap after each
	let rest = room - 1 - 1 - saved;
	const inRest = (width: number) => {
		if (rest - 1 - width < name + BAR) {
			return 0;
		}
		rest -= 1 + width;
		return width;
	};
	const pct = inRest(widest(percent));
	const count = pct === 0 ? 0 : inRest(widest((c) => `×${c.count}`));
	const bars = Math.min(BAR, Math.max(BAR_MIN, rest - name));
	return {
		name: Math.max(1, Math.min(name, rest - bars)),
		bars,
		saved,
		pct,
		count,
	};
};

// the cells between the turns' bars and the names of their models
const LEGEND_GAP = 2;

// the cells between two shortcuts
const KEYS_GAP = 2;

// items in rows of at most `room` cells, one at least in each
const inRows = <T extends { width: number }>(items: T[], room: number) => {
	const rows: T[][] = [];
	let used = 0;
	for (const item of items) {
		const row = rows.at(-1);
		if (row !== undefined && used + KEYS_GAP + item.width <= room) {
			row.push(item);
			used += KEYS_GAP + item.width;
		} else {
			rows.push([item]);
			used = item.width;
		}
	}
	return rows;
};

export const paneView = ({
	e,
	els,
	t,
	root,
	rain,
	hint,
	tabKeys,
	hideKey,
	onToggle,
	list,
	main,
	runs,
	servers,
	gain,
	work,
	uncommitted,
	git,
	pr,
	tag,
	since,
	background,
	scheduled,
	marks,
	commands,
	historyAt,
	onHistoryScroll,
	scrolls,
	onBoxScroll,
	onAreas,
	agentsAt,
	onAgentsScroll,
	onCards,
	onHistoryTop,
}: PaneValues) => {
	const { Box, Button, Link, Text } = els;
	const frame = Math.floor(t / 100);
	const spin = SPINNER[frame % SPINNER.length];
	const busy = isBusy(list, runs, work);
	const glow = C[(busy ? GLOW[frame % GLOW.length] : undefined) ?? "mauve"];
	const width = Math.max(30, e.props.bodyColumns);
	// cells inside the pane's padding: a section's rows, and the header's rule
	const inner = width - 2;
	const at = busy ? (frame % (inner + 6)) - 3 : -3;
	const lit = [at, at + 3].map((n) => Math.min(inner, Math.max(0, n))) as [
		number,
		number,
	];
	// the models of the turns, named beside the bars in their colors: a name a
	// row, a second to a row past those
	const families = [
		...new Set(
			marks.slice(-inner).flatMap((m) => familyOf(m.model ?? "") || []),
		),
	].sort(byFamily);
	const legend = Array.from({ length: SPARK_ROWS }, (_, i) =>
		families.filter((_, k) => k % SPARK_ROWS === i),
	);
	const legendCells = Math.max(...legend.map((l) => cells(l.join(" "))));
	const spark = marks.slice(
		-(inner - (legendCells === 0 ? 0 : LEGEND_GAP + legendCells)),
	);
	const longest = Math.max(1, ...spark.map((m) => m.ms));
	// a turn's bar, an eighth of a row at least, in each row from the top down
	const steps = SPARK.length;
	const sparkRows = Array.from({ length: SPARK_ROWS }, (_, i) => {
		const under = (SPARK_ROWS - 1 - i) * steps;
		// neighbors that look alike in one piece
		const pieces: { ok: boolean; color: string; text: string }[] = [];
		for (const { ms, ok, model } of spark) {
			const color = model === undefined ? C.overlay : modelColor(model);
			const high = Math.max(1, Math.ceil((ms / longest) * SPARK_ROWS * steps));
			const cell =
				high <= under ? " " : (SPARK[Math.min(steps, high - under) - 1] ?? "");
			const last = pieces.at(-1);
			if (last?.ok === ok && last.color === color) {
				last.text += cell;
			} else {
				pieces.push({ ok, color, text: cell });
			}
		}
		return pieces;
	});
	// the longest any background task has run, of those whose start the mod saw
	const oldest = Math.min(...background.flatMap((b) => b.startedAt ?? []));
	// the crons the last stop reported and the servers called, SHOWN of each
	// drawn from where its box is scrolled
	const cronsFrom = clampScroll(scrolls.crons ?? 0, scheduled.length, SHOWN);
	const cronsShown = scheduled.slice(cronsFrom, cronsFrom + SHOWN);
	const mcpFrom = clampScroll(scrolls.mcp ?? 0, servers.length, SHOWN);
	// a value stored before the box had the list has none
	const rtkList = gain?.commands ?? [];
	const rtkFrom = clampScroll(scrolls.rtk ?? 0, rtkList.length, SHOWN);
	const rtkShown = rtkList.slice(rtkFrom, rtkFrom + SHOWN);
	const rtkWidths = rtkColumns(rtkList, inner);
	const rtkMost = Math.max(0, ...rtkList.map((c) => tokensOf(c.saved)));
	const gitFrom = clampScroll(scrolls.git ?? 0, git.commits.length, SHOWN);
	const commitsShown = git.commits.slice(gitFrom, gitFrom + SHOWN);
	const canScrollGit = git.commits.length > SHOWN;
	// newest first
	const runsFrom = clampScroll(scrolls.skills ?? 0, runs.length, SHOWN);
	const runsShown = [...runs].reverse().slice(runsFrom, runsFrom + SHOWN);
	const turnStats =
		marks.length === 0
			? ""
			: `  ${marks.length} turn${marks.length === 1 ? "" : "s"} · avg ${elapsed(
					marks.reduce((n, m) => n + m.ms, 0) / marks.length,
				)} · max ${elapsed(Math.max(...marks.map((m) => m.ms)))}`;
	if ("Raster" in els) {
		rain.columns = width;
	}
	// docked, the pane fills its height so the rain sits on the bottom edge;
	// inline, the frame fits the tree and would grow to bodyRows instead
	const floor =
		e.props.placement === "dock" ? e.props.scroll.bodyRows : undefined;
	const skill = runs.findLast(isOpenRun);
	const agentsRunning = list.filter((a) => a.status === "running").length;
	// what keeps Claude busy, one mark each, in the colors of their boxes
	const status: { color: string; text: string; isSpinning?: true }[] = [
		...(since > 0
			? [{ color: C.peach, text: `⏳ working ${elapsed(t - since)}` }]
			: []),
		...(skill !== undefined
			? [
					{
						color: C.blue,
						text: `🔧 ${skill.skills.join(", ")}${skill.agent === undefined ? "" : ` @${skill.agent}`} ${elapsed(t - skill.startedAt)}`,
					},
				]
			: []),
		...(agentsRunning > 0
			? [
					{
						color: C.mauve,
						text: `🤖 ${agentsRunning} agent${agentsRunning === 1 ? "" : "s"}`,
					},
				]
			: []),
		// a shell left running keeps going, and its mark turning, while Claude
		// is idle
		...(background.length > 0
			? [
					{
						color: C.yellow,
						isSpinning: true as const,
						text: `${background.length} bg${Number.isFinite(oldest) ? ` ${uptime(t - oldest)}` : ""}`,
					},
				]
			: []),
		...(work.some((w) => w.text === undefined)
			? [{ color: C.green, text: "📝 summarizing" }]
			: []),
	];
	// a PR read for the branch before a checkout is not this one's
	const pull = pr !== null && pr.branch === git.branch ? pr : undefined;
	const gitLine =
		root === undefined
			? "  not a repository"
			: `  ${git.branch ?? "?"}${
					git.upstream === undefined
						? ` (no upstream) · ${uncommitted} uncommitted`
						: ` → ${git.upstream} · ${uncommitted} uncommitted · ↑${git.ahead} ↓${git.behind}`
				}`;
	const prMarks =
		pull === undefined
			? []
			: [
					...(pull.isDraft ? [{ color: C.overlay, text: "✎ draft" }] : []),
					REVIEW[pull.review],
					...(pull.ci === undefined ? [] : [CHECKS[pull.ci]]),
					...(pull.unresolved > 0
						? [{ color: C.peach, text: `💬 ${pull.unresolved} unresolved` }]
						: []),
				];
	const keycap = (k: string) => (
		<Text backgroundColor={C.surface0} color={C.lavender}>{` ${k} `}</Text>
	);
	const workFrom = clampScroll(scrolls.recents ?? 0, work.length, RECENT_SHOWN);
	const workShown = work.slice(workFrom, workFrom + RECENT_SHOWN);
	// The shortcuts, under the rain: wrapped here, not by the surface, so that
	// the rows under the agents' cards are known.
	const shortcut = (key: string, label: string) => ({
		width: cells(` ${key} `) + (label === "" ? 0 : 1 + cells(label)),
		node: (
			<Text>
				{keycap(key)}
				{label !== "" && <Text color={C.subtext}>{` ${label}`}</Text>}
			</Text>
		),
	});
	const close = shortcut(hint, "close");
	const keyRows = inRows(
		[
			{
				...close,
				node: (
					<Button plain key="toggle" onPress={onToggle}>
						{close.node}
					</Button>
				),
			},
			shortcut("ctrl+x tab", "focus"),
			...(tabKeys === "" ? [] : [shortcut(tabKeys, "tabs")]),
			...(hideKey === "" ? [] : [shortcut(hideKey, "hide all")]),
			shortcut(`/${PANE} help`, ""),
		],
		inner,
	);
	// hint falls back to the slash command while no key is bound
	const isUnbound = hint === `/${PANE}`;
	const setup: { text: string; color?: string; indent?: number }[] =
		isUnbound || tabKeys === "" || hideKey === ""
			? [
					{
						text: '⚠ shortcuts not set · you can ask Claude "set up shortcuts per the summary mod README"',
						color: C.yellow,
					},
					{
						text: "or add to ~/.claude/keybindings.json (merge into existing blocks):",
					},
					...(isUnbound
						? [{ text: `"Chat": "ctrl+x s": "command:${PANE}"`, indent: 2 }]
						: []),
					...(hideKey === ""
						? [{ text: '"Chat": "ctrl+x h": "command:panes"', indent: 2 }]
						: []),
					...(tabKeys === ""
						? [
								{
									text: '"Global": "ctrl+<": "pane:previous", "ctrl+>": "pane:next"',
									indent: 2,
								},
								{
									text: 'also "ctrl+shift+," / "ctrl+shift+." if your terminal sends those',
									indent: 2,
								},
							]
						: []),
				]
			: [];
	const setupRows = setup.flatMap(({ text, color = C.subtext, indent = 0 }) =>
		wrap(text, inner - indent).map((row) => ({ text: row, color, indent })),
	);
	const perRow = cardColumns(inner);
	// the main agent first, then its subagents
	const crew = [
		mainRow({
			since,
			last: marks.findLast((m) => m.isAgent !== true)?.ms ?? 0,
			tag,
			...main,
		}),
		...list,
	];
	const cards = cardRows(crew, inner);
	// Under the cards: a blank row, the rain, the shortcuts. The desktop has a
	// Raster too, but one that draws an empty box.
	const cardsFromEnd =
		cards +
		1 +
		(e.surface === "terminal" ? RAIN_ROWS : 0) +
		keyRows.length +
		setupRows.length;
	onCards({ fromEnd: cardsFromEnd, rows: cards, perRow });
	// The boxes from the commit list down are counted from the end up, each its
	// title, its rows and a blank one: how the surface wraps a pull request's
	// link above the commits is a guess, which only a pane with rows to fill
	// needs.
	const mcpRows = Math.min(SHOWN, servers.length);
	const skillsRows = Math.max(1, runsShown.length);
	const belowRtk =
		cardsFromEnd +
		1 +
		(titleRows("model time", turnStats, inner) +
			(spark.length === 0 ? 1 : SPARK_ROWS) +
			1);
	const rtkFromEnd = belowRtk + 1 + rtkShown.length;
	// above rtk's commands its title and the row of its totals
	const belowMcp = gain === null ? belowRtk : rtkFromEnd + 1 + 1;
	// skills and mcp share their rows where each has cells enough
	const half = Math.floor((inner - PAIR_GAP) / 2);
	const isPaired = servers.length > 0 && half >= PAIR_MIN;
	const skillsRoom = isPaired ? half : inner;
	const mcpRoom = isPaired ? inner - PAIR_GAP - half : inner;
	const pairFromEnd = belowMcp + 1 + Math.max(skillsRows, mcpRows);
	const mcpFromEnd = isPaired ? pairFromEnd : belowMcp + 1 + mcpRows;
	const skillsFromEnd = isPaired
		? pairFromEnd
		: (servers.length === 0 ? belowMcp : mcpFromEnd + 1) + 1 + skillsRows;
	// where the gap between them is halved, the pane's padding counted
	const split = 1 + half + PAIR_GAP / 2;
	const gitRows = Math.max(1, commitsShown.length);
	const gitFromEnd = skillsFromEnd + 1 + 1 + gitRows;
	// The commands list's first row in the tree, for the wheel: the header and
	// the rule a row each, then each section above the list with its title and
	// the blank row under it: scheduled (a row a cron) and recents (a row an
	// item), then the commands title
	// and the rows of the background work it holds above the list.
	const recentsTop = 2 + (scheduled.length > 0 ? 2 + cronsShown.length : 0) + 1;
	const recentsRows = Math.max(1, workShown.length);
	const historyTop = recentsTop + recentsRows + 1 + 1 + pinnedRows(background);
	onHistoryTop(historyTop);
	const listRows = Math.min(HISTORY_ROWS, listed(commands, background).length);
	const linkRows = Math.ceil(cells(pull?.url ?? "") / (inner - 2));
	onAreas(
		[
			{ box: "crons", top: 3, rows: cronsShown.length },
			{ box: "recents", top: recentsTop, rows: recentsRows },
			{ box: "git", fromEnd: gitFromEnd, rows: gitRows },
			{
				box: "skills",
				fromEnd: skillsFromEnd,
				rows: skillsRows,
				...(isPaired ? { columns: [0, split] as [number, number] } : {}),
			},
			{
				box: "mcp",
				fromEnd: mcpFromEnd,
				rows: mcpRows,
				...(isPaired ? { columns: [split, width] as [number, number] } : {}),
			},
			{ box: "rtk", fromEnd: rtkFromEnd, rows: rtkShown.length },
		],
		historyTop +
			// a line says so when there is no command at all
			(background.length === 0 ? Math.max(1, listRows) : listRows) +
			1 +
			titleRows("git", gitLine, inner, canScrollGit ? ARROWS : 0) +
			(pull === undefined ? 0 : isMergeable(pull) ? 2 + linkRows : 1) +
			gitFromEnd,
	);
	// a section's title row, ruled to the pane's edge
	const title = (name: string, color: string, note?: string) =>
		sectionTitle({
			els,
			title: name,
			color,
			room: inner,
			...(note === undefined ? {} : { note }),
		});

	const skillsList = [
		scrollTitle({
			els,
			title: "skills",
			color: C.blue,
			room: skillsRoom,
			at: runsFrom,
			rows: SHOWN,
			count: runs.length,
			onScroll: (by) => onBoxScroll("skills", by),
			keyPrefix: "skills",
		}),
		...(runs.length === 0
			? [<Text color={C.overlay}>no skill yet</Text>]
			: runsShown.map((r) => {
					const names = r.skills.join(", ");
					const by = r.agent === undefined ? "" : ` @${r.agent}`;
					const took = elapsed((r.endedAt ?? t) - r.startedAt);
					const roomBy = (model: string) =>
						skillsRoom -
						2 -
						cells(by) -
						(model === "" ? 0 : 1 + cells(model)) -
						1 -
						cells(took);
					// the names matter most: the effort, the model's version and then
					// the model leave the row before they are cut
					const model =
						[
							[r.model, r.effort].filter(Boolean).join(" · "),
							r.model,
							familyOf(r.model),
						].find((said) => cells(names) <= roomBy(said)) ?? "";
					return (
						<Text wrap="truncate-end">
							{r.result === undefined ? (
								<Text color={C.peach}>{spin}</Text>
							) : (
								<Text color={RUN[r.result].color}>{RUN[r.result].icon}</Text>
							)}{" "}
							<Text
								bold={r.result === undefined}
								color={r.result === undefined ? C.text : C.subtext}
							>
								{fit(names, Math.max(1, roomBy(model)))}
							</Text>
							{by !== "" && <Text color={C.overlay}>{by}</Text>}
							{model !== "" && (
								<Text color={modelColor(r.model)}>{` ${model}`}</Text>
							)}{" "}
							<Text color={C.overlay}>{took}</Text>
						</Text>
					);
				})),
	];
	const mcpList = [
		scrollTitle({
			els,
			title: "mcp",
			color: C.pink,
			room: mcpRoom,
			at: mcpFrom,
			rows: SHOWN,
			count: servers.length,
			onScroll: (by) => onBoxScroll("mcp", by),
			keyPrefix: "mcp",
		}),
		...servers.slice(mcpFrom, mcpFrom + SHOWN).map((s) => {
			const calls = `×${s.calls}`;
			const when = ago(t - s.at);
			// the server matters most: the tool gives way, then who called it
			const free = mcpRoom - 2 - 1 - cells(calls) - 1 - cells(when);
			const agent = s.agent === undefined ? "" : ` @${s.agent}`;
			const by = cells(s.server) + cells(agent) <= free ? agent : "";
			const server = fit(s.server, Math.max(1, free));
			const toolRoom = free - cells(server) - cells(by) - 1;
			return (
				<Text wrap="truncate-end">
					{s.running > 0 || s.result === undefined ? (
						<Text color={C.peach}>{spin}</Text>
					) : (
						<Text color={MARK[s.result].color}>{MARK[s.result].icon}</Text>
					)}{" "}
					<Text color={C.text}>{server}</Text>{" "}
					<Text color={C.overlay}>{calls}</Text>
					{toolRoom >= Math.min(TOOL_MIN, cells(s.tool)) && (
						<Text color={C.subtext}>{` ${fit(s.tool, toolRoom)}`}</Text>
					)}
					{by !== "" && <Text color={C.overlay}>{by}</Text>}{" "}
					<Text color={C.overlay}>{when}</Text>
				</Text>
			);
		}),
	];

	return (
		<Box
			flexDirection="column"
			width={width}
			{...(floor === undefined ? {} : { minHeight: floor })}
		>
			<Box paddingX={1} justifyContent="space-between">
				<Box gap={2}>
					<Text bold color={glow}>
						SUMMARY
					</Text>
					{status.length > 0 && (
						<Text wrap="truncate-end">
							{status.map((m, i) => (
								<Text color={m.color}>
									{m.isSpinning && (
										<Text color={C.peach}>{`${i > 0 ? "  " : ""}${spin}`}</Text>
									)}
									{`${m.isSpinning ? " " : i > 0 ? "  " : ""}${m.text}`}
								</Text>
							))}
						</Text>
					)}
				</Box>
				<Text color={modelColor(tag)}>{tag}</Text>
			</Box>
			<Box paddingX={1}>
				<Text>
					<Text color={C.surface0}>{"━".repeat(lit[0])}</Text>
					<Text color={C.lavender}>{"━".repeat(lit[1] - lit[0])}</Text>
					<Text color={C.surface0}>{"━".repeat(inner - lit[1])}</Text>
				</Text>
			</Box>
			{/* crons, only while there are some: what runs next leads */}
			{scheduled.length > 0 && (
				<Box flexDirection="column" marginBottom={1} paddingX={1}>
					{scrollTitle({
						els,
						title: "scheduled",
						room: inner,
						color: C.lavender,
						at: cronsFrom,
						rows: SHOWN,
						count: scheduled.length,
						onScroll: (by) => onBoxScroll("crons", by),
						keyPrefix: "crons",
					})}
					{cronsShown.map((c) => {
						const at = nextFire(c.schedule, t);
						return (
							<Text wrap="truncate-end">
								<Text color={C.lavender}>{c.recurring ? "↻" : "◷"}</Text>{" "}
								<Text color={C.text}>
									{at === undefined
										? c.schedule
										: `${hhmm(at, t)} in ${ago(at - t)}`}
								</Text>{" "}
								<Text color={C.subtext}>{c.prompt}</Text>
							</Text>
						);
					})}
				</Box>
			)}
			<Box flexDirection="column" marginBottom={1} paddingX={1}>
				{scrollTitle({
					els,
					title: "recents",
					color: C.green,
					room: inner,
					at: workFrom,
					rows: RECENT_SHOWN,
					count: work.length,
					onScroll: (by) => onBoxScroll("recents", by),
					keyPrefix: "recents",
				})}
				{work.length === 0 && (
					<Text color={C.overlay}>no finished work yet</Text>
				)}
				{workShown.map((w, i) => {
					const isNewest = workFrom + i === 0;
					const said = w.text ?? "summarizing…";
					// after the summary, two cells apart. One too long for the row
					// takes the place of the tokens, then of how long it took, and
					// only then is cut.
					const took = [
						`${ago(t - w.at)} ago`,
						elapsed(w.durationMs),
						...(w.tokens === undefined ? [] : [kilo(w.tokens)]),
					];
					const room = () => inner - 2 - 2 - cells(took.join(" · "));
					while (took.length > 1 && cells(said) > room()) {
						took.pop();
					}
					return (
						<Text wrap="truncate-end">
							{w.text === undefined ? (
								<Text color={C.peach}>{spin}</Text>
							) : (
								<Text color={C.green}>✓</Text>
							)}{" "}
							<Text
								bold={isNewest}
								color={!isNewest || w.text === undefined ? C.subtext : C.text}
							>
								{fit(said, Math.max(1, room()))}
							</Text>
							{"  "}
							<Text color={C.overlay}>{took.join(" · ")}</Text>
						</Text>
					);
				})}
			</Box>
			{historyBox({
				els,
				t,
				width,
				commands,
				background,
				offset: historyAt,
				onScroll: onHistoryScroll,
			})}
			<Box flexDirection="column" marginBottom={1} paddingX={1}>
				{sectionTitle({
					els,
					title: "git",
					color: C.peach,
					note: gitLine,
					room: inner,
					...(canScrollGit
						? {
								endCells: ARROWS,
								end: arrows({
									els,
									at: gitFrom,
									rows: SHOWN,
									count: git.commits.length,
									onScroll: (by) => onBoxScroll("git", by),
									keyPrefix: "git",
								}),
							}
						: {}),
				})}
				{pull !== undefined && (
					<Text wrap="truncate-end">
						<Text color={C.lavender}>{`PR #${pull.number}`}</Text>
						{prMarks.map((m, i) => (
							<Text color={m.color}>{`${i === 0 ? " " : " · "}${m.text}`}</Text>
						))}
					</Text>
				)}
				{pull !== undefined && isMergeable(pull) && (
					<Box flexDirection="column" paddingLeft={2}>
						<Text color={C.green} wrap="truncate-end">
							⇢ ready: merge it in the web UI
						</Text>
						<Text color={C.blue}>
							<Link href={pull.url} />
						</Text>
					</Box>
				)}
				{git.commits.length === 0 && (
					<Text color={C.overlay}>no commit yet</Text>
				)}
				{commitsShown.map((c, i) => {
					const isAhead = gitFrom + i < git.ahead;
					const age = `${ago(t - c.at)} ago`;
					// the mark, the hash and the gap before the time stay: the
					// subject gives way
					const room = inner - 2 - cells(c.hash) - 1 - 2 - cells(age);
					return (
						<Text wrap="truncate-end">
							{git.upstream === undefined ? (
								<Text color={C.overlay}>·</Text>
							) : isAhead ? (
								<Text color={C.yellow}>↑</Text>
							) : (
								<Text color={C.green}>✓</Text>
							)}{" "}
							<Text color={C.overlay}>{c.hash}</Text>{" "}
							<Text color={isAhead ? C.text : C.subtext}>
								{fit(c.subject, Math.max(1, room))}
							</Text>
							{"  "}
							<Text color={C.overlay}>{age}</Text>
						</Text>
					);
				})}
			</Box>
			{isPaired ? (
				<Box marginBottom={1} paddingX={1} gap={PAIR_GAP}>
					<Box flexDirection="column" width={skillsRoom} flexShrink={0}>
						{skillsList}
					</Box>
					<Box flexDirection="column" width={mcpRoom} flexShrink={0}>
						{mcpList}
					</Box>
				</Box>
			) : (
				<Box flexDirection="column" marginBottom={1} paddingX={1}>
					{skillsList}
				</Box>
			)}
			{servers.length > 0 && !isPaired && (
				<Box flexDirection="column" marginBottom={1} paddingX={1}>
					{mcpList}
				</Box>
			)}
			{gain !== null && (
				<Box flexDirection="column" marginBottom={1} paddingX={1}>
					{scrollTitle({
						els,
						title: "rtk",
						color: C.yellow,
						room: inner,
						at: rtkFrom,
						rows: SHOWN,
						count: rtkList.length,
						onScroll: (by) => onBoxScroll("rtk", by),
						keyPrefix: "rtk",
					})}
					<Text wrap="truncate-end">
						{rtkTotals(gain, inner).map((total, i) => (
							<Text>
								{i > 0 && "  "}
								<Text color={C.subtext}>{total.scope}</Text>{" "}
								<Text color={impactOf(total.pct)}>{total.saved}</Text>{" "}
								<Text bold={total.pct >= 50} color={impactOf(total.pct)}>
									{total.share}
								</Text>
								{total.count !== "" && (
									<Text color={C.overlay}>{` ${total.count}`}</Text>
								)}
							</Text>
						))}
					</Text>
					{rtkShown.length > 0 && (
						<Box flexDirection="column" mono>
							{rtkShown.map((c) => {
								const { bars, saved, pct, count } = rtkWidths;
								const impact = impactOf(c.pct);
								const name = fit(c.name, rtkWidths.name);
								const filled = bar(tokensOf(c.saved) / rtkMost, bars);
								return (
									<Text wrap="truncate-end">
										<Text color={C.subtext}>
											{name + " ".repeat(rtkWidths.name - cells(name))}
										</Text>{" "}
										<Text color={impact}>{filled}</Text>
										<Text color={C.surface1}>
											{"░".repeat(bars - cells(filled))}
										</Text>{" "}
										<Text color={impact}>{c.saved.padStart(saved)}</Text>
										{pct > 0 && (
											<Text bold={c.pct >= 50} color={impact}>
												{` ${percent(c).padStart(pct)}`}
											</Text>
										)}
										{count > 0 && (
											<Text color={C.overlay}>
												{` ${`×${c.count}`.padStart(count)}`}
											</Text>
										)}
									</Text>
								);
							})}
						</Box>
					)}
				</Box>
			)}
			<Box flexDirection="column" marginBottom={1} paddingX={1}>
				{title("model time", C.sky, turnStats)}
				{spark.length === 0 ? (
					<Text color={C.overlay}>no turn yet</Text>
				) : (
					// the names at the pane's edge, the bars growing toward them
					<Box gap={LEGEND_GAP} justifyContent="space-between">
						<Box flexDirection="column" flexShrink={0} mono>
							{sparkRows.map((pieces) => (
								<Text wrap="truncate-end">
									{pieces.map((p) => (
										// one aborted or failed is dim
										<Text color={p.color} dimColor={!p.ok}>
											{p.text}
										</Text>
									))}
								</Text>
							))}
						</Box>
						{legendCells > 0 && (
							<Box flexDirection="column" flexShrink={0}>
								{legend.map((names) => (
									<Box gap={1}>
										{names.map((name) => (
											<Text color={modelColor(name)}>{name}</Text>
										))}
									</Box>
								))}
							</Box>
						)}
					</Box>
				)}
			</Box>
			{/* the main one always there */}
			{agentsBox({
				els,
				t,
				inner,
				list: crew,
				offset: agentsAt,
				onScroll: (by) => onAgentsScroll(by, perRow),
			})}
			{/* the rain and the shortcuts stand on the bottom edge */}
			<Box flexGrow={1} />
			{"Raster" in els && (
				<els.Raster
					key={RAIN}
					columns={width}
					rows={RAIN_ROWS}
					cells={rainCells(
						rain.t,
						width,
						RAIN_ROWS,
						rain.pace === 0 ? rainMessage(width, rain.idleSince, t) : undefined,
					)}
				/>
			)}
			<Box flexDirection="column" paddingX={1}>
				{keyRows.map((row) => (
					<Box gap={KEYS_GAP}>{row.map((k) => k.node)}</Box>
				))}
				{setupRows.map((r) => (
					<Box paddingLeft={r.indent}>
						<Text color={r.color}>{r.text}</Text>
					</Box>
				))}
			</Box>
		</Box>
	);
};
