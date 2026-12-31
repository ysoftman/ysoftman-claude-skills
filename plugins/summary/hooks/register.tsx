import type { ClassicHookInputs, EngineInterface, Register } from "claude-code";
import { atom, read, update } from "claude-code";
import type {
	AgentRow,
	BackgroundTask,
	CommandRun,
	Commit,
	McpServer,
	RepoState,
	RtkState,
	SessionCron,
	SkillRun,
	TurnMark,
	WorkItem,
} from "../types";
import {
	clip,
	cut,
	firstLine,
	mcpName,
	newTokens,
	notifiedEnds,
	type OutputEnd,
	outputEnd,
	plain,
	plainTree,
	rtkCommands,
	rtkGain,
	short,
	totalTokens,
} from "./format";
import {
	clampHistory,
	clampScroll,
	HISTORY_MAX,
	HISTORY_ROWS,
	listed,
} from "./history";
import { isTheme, THEMES, type ThemeName, themeOf } from "./palettes";
import { type Area, type Cards, paneView, type ScrollBox } from "./pane";
import { readPullRequest } from "./pr";
import {
	newRain,
	RAIN,
	RAIN_MS,
	RAIN_ROWS,
	rainCells,
	rainMessage,
	rainSpeed,
} from "./rain";
import { FRAME_MS, lookFor } from "./sprites";
import {
	end,
	isBusy,
	isGone,
	isLive,
	isOpenRun,
	isRunning,
	RUN_END,
	STATUS,
	sync,
	TURN_END,
} from "./status";
import { C, KEPT, PANE, RECENT_SHOWN, SHOWN, wear } from "./theme";

const agents = atom({ plugin: "summary", key: "agents" } as const, []);

const main = atom({ plugin: "summary", key: "main" } as const, { ask: "" });

const now = atom({ plugin: "summary", key: "now" } as const, 0);

const recent = atom({ plugin: "summary", key: "recent" } as const, []);

const dirty = atom({ plugin: "summary", key: "dirty" } as const, 0);

const skillRuns = atom({ plugin: "summary", key: "runs" } as const, []);

const mainModel = atom({ plugin: "summary", key: "model" } as const, "");

const paneShown = atom({ plugin: "summary", key: "shown" } as const, false);

const chord = atom({ plugin: "summary", key: "chord" } as const, "");

const tabs = atom({ plugin: "summary", key: "tabs" } as const, "");

const hideKey = atom({ plugin: "summary", key: "hideKey" } as const, "");

// /panes hid every mod pane: null while shown, else whether this one was open
const panesHidden = atom(
	{ plugin: "summary", key: "panesHidden" } as const,
	null,
);

// a reload raises session.start again, so the pane opens on its own only once
const autoOpened = atom(
	{ plugin: "summary", key: "autoOpened" } as const,
	false,
);

// when the main turn in progress began; 0 while Claude is idle
const working = atom({ plugin: "summary", key: "working" } as const, 0);

// background work and session crons as the last stop reported them; a task
// also keeps what the Bash call that began it told (taskRow), and ends when
// its output's closing line, a task notification or TaskStop says so
const tasks = atom({ plugin: "summary", key: "tasks" } as const, []);

const crons = atom({ plugin: "summary", key: "crons" } as const, []);

const turns = atom({ plugin: "summary", key: "turns" } as const, []);

const repo = atom({ plugin: "summary", key: "repo" } as const, {
	ahead: 0,
	behind: 0,
	commits: [],
});

const pullRequest = atom({ plugin: "summary", key: "pr" } as const, null);

// the Bash commands Claude and its subagents ran, newest first, and the first
// one shown
const commands = atom({ plugin: "summary", key: "commands" } as const, []);

const historyAt = atom({ plugin: "summary", key: "historyAt" } as const, 0);

// the first cron and MCP server their boxes show, and the first line of the
// agents' cards once they scrolled
const scrollAt = atom({ plugin: "summary", key: "scrollAt" } as const, {
	crons: 0,
	mcp: 0,
});

// MCP servers called this session, the latest first
const mcp = atom({ plugin: "summary", key: "mcp" } as const, []);

// rtk's token savings, null while rtk is missing or its output unreadable
const rtk = atom({ plugin: "summary", key: "rtk" } as const, null);

// The theme the pane wears, a name in THEMES. The store keeps it for the
// sessions to come under THEME_KEY; this holds it for the session, so a write
// draws the pane again.
const theme = atom({ plugin: "summary", key: "theme" } as const, "mocha");

const THEME_KEY = "theme";

const TURNS_MAX = 200;

// gh goes over the network, so the PR is read at most once a minute
const PR_MS = 60_000;

// Git is read at the end of a turn's work and as the pane opens; this often
// too, for what no event tells.
const GIT_MS = 60_000;

// the 100 ms ticks between redraws while background work runs
const BG_TICKS = 2;

// a running task's output is read this often, this many bytes from its end
const TAIL_MS = 10_000;
const TAIL_BYTES = 2048;

const PR_CHANGE = /\bgit\s+(?:-C\s+\S+\s+)?push\b|\bgh\s+pr\b/;

const line = (s: string) => cut(s.split("\n")[0] ?? "", 120);

// every line of a command on one row, so a multi-line one does not look cut
const oneRow = (s: string) =>
	cut(
		s
			.split("\n")
			.map((l) => plain(l).trim())
			.filter(Boolean)
			.join(" ↵ "),
		200,
	);

const SUMMARY =
	"You write one-line entries for a log of finished work. Given what the user asked and the " +
	"coding assistant's final reply, say what the assistant did in at most 40 characters, in the " +
	"language of the reply, as a terse phrase. Describe the action taken, not the content it " +
	"reported. No quotes, no markdown, no trailing period.";

const patch = async (
	$: EngineInterface,
	id: string,
	fn: (a: AgentRow) => AgentRow | undefined,
) => {
	if ((await read($, agents)).some((a) => a.id === id && fn(a) !== undefined)) {
		await update($, agents, (list) =>
			list.map((a) => (a.id === id ? (fn(a) ?? a) : a)),
		);
	}
};

// the main agent's latest tool, none once its turn is over
const noteTool = async ($: EngineInterface, tool: string | undefined) => {
	if ((await read($, main)).tool !== tool) {
		await update($, main, ({ ask }) => ({
			ask,
			...(tool === undefined ? {} : { tool }),
		}));
	}
};

const summarize = async ($: EngineInterface, ask: string, answer: string) => {
	try {
		const done = await $.model.complete({
			model: "haiku",
			system: SUMMARY,
			prompt: `User asked:\n${ask}\n\nAssistant replied:\n${answer}`,
			maxTokens: 60,
			timeoutMs: 20_000,
		});
		const line = done.isAnswered ? done.text.split("\n")[0]?.trim() : undefined;
		return line ? cut(line, 60) : firstLine(answer);
	} catch {
		return firstLine(answer);
	}
};

let prAt = Number.NEGATIVE_INFINITY;
let prBranch: string | undefined;
let prRun: Promise<unknown> = Promise.resolve();

// a checkout reads the new branch's PR without waiting
const refreshPr = (
	$: EngineInterface,
	root: string | undefined,
	force = false,
) => {
	const run = prRun.then(async () => {
		const { branch } = await read($, repo);
		const t = await $.clock.now();
		if (!force && branch === prBranch && t - prAt < PR_MS) {
			return;
		}
		prAt = t;
		prBranch = branch;
		const next =
			root === undefined || branch === undefined
				? null
				: await readPullRequest($, root, branch);
		if (JSON.stringify(next) !== JSON.stringify(await read($, pullRequest))) {
			await update($, pullRequest, () => next);
		}
	});
	prRun = run.catch(() => undefined);
	return prRun;
};

// "## main...origin/main [ahead 1, behind 2]", the head line of `status -b`,
// and the last commits: the first `ahead` of them are not pushed yet.
const refreshRepo = async ($: EngineInterface, root: string, head: string) => {
	const m =
		/^## (?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(
			head,
		);
	const count = (word: string) =>
		Number(new RegExp(`${word} (\\d+)`).exec(m?.[3] ?? "")?.[1] ?? 0);
	const log = await $.process
		.run(
			[
				"git",
				"-C",
				root,
				"log",
				"-n",
				String(KEPT),
				"--format=%h%x09%ct%x09%s",
			],
			{
				timeoutMs: 5_000,
			},
		)
		.catch(() => undefined);
	const commits: Commit[] =
		log?.exitCode === 0
			? log.stdout
					.split("\n")
					.map((l) => l.split("\t"))
					.filter((f) => f.length >= 3)
					.map(([hash = "", at = "0", ...subject]) => ({
						hash,
						at: Number(at) * 1000,
						// a subject can hold one (a title pasted with ^C in it)
						subject: plain(subject.join("\t")),
					}))
			: [];
	const next: RepoState = {
		...(m?.[1] === undefined ? {} : { branch: m[1] }),
		...(m?.[2] === undefined ? {} : { upstream: m[2] }),
		ahead: count("ahead"),
		behind: count("behind"),
		commits,
	};
	if (JSON.stringify(next) !== JSON.stringify(await read($, repo))) {
		await update($, repo, () => next);
	}
};

const readRtk = async ($: EngineInterface, args: string[], cwd?: string) => {
	const run = await $.process
		.run(["rtk", "gain", ...args], {
			timeoutMs: 5_000,
			...(cwd === undefined ? {} : { cwd }),
		})
		.catch(() => undefined);
	return run?.exitCode === 0 ? run.stdout : "";
};

let rtkRun: Promise<unknown> = Promise.resolve();

// rtk missing, failing or hanging leaves no box and holds nothing up; -p
// counts under the repository, wherever the session's shell has gone since
const refreshRtk = ($: EngineInterface, root: string | undefined) => {
	rtkRun = rtkRun
		.then(async () => {
			const [all, project, list] = await Promise.all([
				readRtk($, ["-f", "json"]).then(rtkGain),
				readRtk($, ["-p", "-f", "json"], root).then(rtkGain),
				// without --text it is a full-screen dashboard while rtk's proxy
				// runs; an rtk that doesn't know the flag leaves no list
				readRtk($, ["--text"]).then(rtkCommands),
			]);
			const next: RtkState =
				all === undefined || project === undefined
					? null
					: {
							all,
							project,
							...(list.length === 0 ? {} : { commands: list }),
						};
			if (JSON.stringify(next) !== JSON.stringify(await read($, rtk))) {
				await update($, rtk, () => next);
			}
		})
		.catch(() => undefined);
	return rtkRun;
};

// One read at a time, so an older read cannot land after a newer one.
let reading: Promise<unknown> = Promise.resolve();

const refreshGit = ($: EngineInterface, root: string | undefined) => {
	const run = reading.then(() => readGit($, root));
	reading = run.catch(() => undefined);
	return run;
};

const readGit = async ($: EngineInterface, root: string | undefined) => {
	if (root === undefined) {
		return;
	}
	const run = await $.process
		.run(
			[
				"git",
				"-C",
				root,
				"status",
				"--porcelain=v1",
				"--branch",
				"--untracked-files=all",
			],
			{
				timeoutMs: 5_000,
			},
		)
		.catch(() => undefined);
	if (run === undefined || run.exitCode !== 0) {
		return;
	}
	const lines = run.stdout.split("\n");
	await refreshRepo($, root, lines[0]?.startsWith("## ") ? lines[0] : "");
	// one line a path, a rename's too
	const count = lines.filter(
		(l) => l.length > 3 && !l.startsWith("## "),
	).length;
	if ((await read($, dirty)) !== count) {
		await update($, dirty, () => count);
	}
};

// how many commands the list holds: all but those whose shell still runs
const listedCount = async ($: EngineInterface) =>
	listed(await read($, commands), (await read($, tasks)).filter(isRunning))
		.length;

const scrollHistory = async ($: EngineInterface, by: number) => {
	const at = await read($, historyAt);
	const count = await listedCount($);
	// from the row drawn first: the list loses a row when a command's shell
	// takes its place above it
	const next = clampHistory(clampHistory(at, count) + by, count);
	if (next !== at) {
		await update($, historyAt, () => next);
	}
};

// A box of SHOWN rows moved by `by`, kept within its list; whether the rows in
// view changed.
const scrollShown = async (
	$: EngineInterface,
	box: ScrollBox | "agents",
	count: number,
	by: number,
	rows = SHOWN,
) => {
	const at = (await read($, scrollAt))[box] ?? 0;
	// from the row drawn first: the list may have shrunk since
	const from = clampScroll(at, count, rows);
	const next = clampScroll(from + by, count, rows);
	if (next !== at) {
		// each field named: a value stored while background work had a box of
		// its own still carries that box's
		await update(
			$,
			scrollAt,
			({ crons, mcp, agents, recents, git, skills, rtk }) => ({
				crons,
				mcp,
				...(agents === undefined ? {} : { agents }),
				...(recents === undefined ? {} : { recents }),
				...(git === undefined ? {} : { git }),
				...(skills === undefined ? {} : { skills }),
				...(rtk === undefined ? {} : { rtk }),
				[box]: next,
			}),
		);
	}
	return next !== from;
};

// a list moved by `by` rows; whether those in view changed
const scrollBox = async ($: EngineInterface, box: ScrollBox, by: number) => {
	const counts: Record<ScrollBox, number> = {
		crons: (await read($, crons)).length,
		recents: (await read($, recent)).length,
		git: (await read($, repo)).commits.length,
		skills: (await read($, skillRuns)).length,
		mcp: (await read($, mcp)).length,
		rtk: (await read($, rtk))?.commands?.length ?? 0,
	};
	const rows = box === "recents" ? RECENT_SHOWN : SHOWN;
	return scrollShown($, box, counts[box], by, rows);
};

// scrolled down, the rows in view stay as one comes in on top
const keepView = async ($: EngineInterface, box: "recents" | "skills") => {
	if (((await read($, scrollAt))[box] ?? 0) > 0) {
		await scrollBox($, box, 1);
	}
};

const addRun = async ($: EngineInterface, run: SkillRun) => {
	await update($, skillRuns, (l) => [...l, run].slice(-KEPT));
	await keepView($, "skills");
};

// the agents' cards moved by `by` lines of `perRow`
const scrollAgents = async ($: EngineInterface, perRow: number, by: number) =>
	scrollShown(
		$,
		"agents",
		// the main agent's card too
		Math.ceil(((await read($, agents)).length + 1) / perRow),
		by,
	);

// A new command goes on top. A list at its top follows the newest; one
// scrolled down keeps the rows in view where they are.
const startCommand = async ($: EngineInterface, run: CommandRun) => {
	await update($, commands, (list) =>
		[run, ...list.filter((c) => c.id !== run.id)].slice(0, HISTORY_MAX),
	);
	const at = await read($, historyAt);
	const next = at === 0 ? 0 : clampHistory(at + 1, await listedCount($));
	if (next !== at) {
		await update($, historyAt, () => next);
	}
};

const endCommand = async (
	$: EngineInterface,
	id: string,
	ran: { deny?: string; isError?: true },
	shell: string | undefined,
) => {
	if (!(await read($, commands)).some((c) => c.id === id)) {
		return;
	}
	const endedAt = await $.clock.now();
	const result: CommandRun["result"] =
		ran.deny !== undefined
			? "denied"
			: ran.isError === true
				? "failed"
				: shell === undefined
					? "ok"
					: "bg";
	await update($, commands, (list) =>
		list.map((c) =>
			c.id === id
				? { ...c, endedAt, result, ...(shell === undefined ? {} : { shell }) }
				: c,
		),
	);
};

// An MCP call counts under its server, which keeps the latest tool, caller and
// result; a gateway tool (execute*) names the operation it runs in `name`.
const startMcp = async (
	$: EngineInterface,
	tool: string,
	agentId: string | undefined,
	op: unknown,
) => {
	const name = mcpName(tool);
	if (name === undefined) {
		return undefined;
	}
	const [server, called] = name;
	const agent =
		agentId === undefined
			? undefined
			: ((await read($, agents)).find((a) => a.id === agentId)?.label ??
				agentId.slice(0, 8));
	const at = await $.clock.now();
	await update($, mcp, (list) => {
		const was = list.find((s) => s.server === server);
		const row: McpServer = {
			server,
			tool:
				called.startsWith("execute") && typeof op === "string" ? op : called,
			calls: (was?.calls ?? 0) + 1,
			running: (was?.running ?? 0) + 1,
			at,
			...(agent === undefined ? {} : { agent }),
		};
		return [row, ...list.filter((s) => s.server !== server)];
	});
	return server;
};

const endMcp = async (
	$: EngineInterface,
	server: string,
	ran: { deny?: string; isError?: true },
) => {
	const result: McpServer["result"] =
		ran.deny !== undefined ? "denied" : ran.isError === true ? "failed" : "ok";
	await update($, mcp, (list) =>
		list.map((s) =>
			s.server === server
				? { ...s, running: Math.max(0, s.running - 1), result }
				: s,
		),
	);
};

// a background command's shell gone from the tasks list ended or was stopped
const endShells = async ($: EngineInterface) => {
	const running = new Set(
		(await read($, tasks)).filter(isRunning).map((b) => b.id),
	);
	const isOver = (c: CommandRun) =>
		c.shell !== undefined && !running.has(c.shell);
	if ((await read($, commands)).some(isOver)) {
		await update($, commands, (list) =>
			list.map(({ shell, ...c }) =>
				shell !== undefined && running.has(shell) ? { ...c, shell } : c,
			),
		);
	}
};

// a task in one key order, absent fields left out, so that the same task
// from a Bash call and from a stop compares equal
const taskRow = (b: BackgroundTask): BackgroundTask => ({
	id: b.id,
	type: b.type,
	status: b.status,
	label: b.label,
	...(b.description === undefined ? {} : { description: b.description }),
	...(b.agent === undefined ? {} : { agent: b.agent }),
	...(b.startedAt === undefined ? {} : { startedAt: b.startedAt }),
	...(b.output === undefined ? {} : { output: b.output }),
	...(b.last === undefined ? {} : { last: b.last }),
});

// A task gone from the engine's own list (stopped, or over unseen): its row
// goes, and a command whose shell it was goes back to the list.
const dropTask = async ($: EngineInterface, id: string) => {
	if ((await read($, tasks)).some((b) => b.id === id)) {
		await update($, tasks, (list) => list.filter((b) => b.id !== id));
		await endShells($);
	}
};

// Running tasks found to be over, by id with how each ended: each takes that
// status, and a command whose shell it was goes back to the list.
const endTasks = async ($: EngineInterface, ended: Map<string, string>) => {
	const ends = (b: BackgroundTask) => isRunning(b) && ended.has(b.id);
	if ((await read($, tasks)).some(ends)) {
		await update($, tasks, (list) =>
			list.map((b) =>
				ends(b) ? taskRow({ ...b, status: ended.get(b.id) ?? b.status }) : b,
			),
		);
		await endShells($);
	}
};

// TaskStop's answer for an id the engine no longer holds, as 2.1.348 words
// it: "No task found with ID: <id>. Running teammates: ..."
const isUnknownTask = (ran: { text?: string; result: unknown }, id: string) =>
	new RegExp(
		`No task found with ID: ${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`,
	).test(
		[ran.text, typeof ran.result === "string" ? ran.result : ""].join("\n"),
	);

// a file's end: its last line, and how the task that writes it ended once
// the engine closed it; undefined while it is empty or unreadable
const readTail = async (
	$: EngineInterface,
	path: string,
): Promise<OutputEnd | undefined> => {
	try {
		const { size } = await $.fs.stat(path);
		const offset = Math.max(0, size - TAIL_BYTES);
		return size === 0
			? undefined
			: outputEnd(await $.fs.read(path, { offset, length: size - offset }));
	} catch {
		return undefined;
	}
};

let tailing = false;

// What each running task wrote last, and whether its output's closing line
// says it is over: where the classic Stop hooks do not run, the way that
// reaches a teammate's tasks too. A file that gives no line keeps the line
// read before.
const refreshTails = async ($: EngineInterface) => {
	const files = (await read($, tasks)).flatMap((b) =>
		isRunning(b) && b.output !== undefined ? [[b.id, b.output] as const] : [],
	);
	if (tailing || files.length === 0) {
		return;
	}
	tailing = true;
	try {
		const tails = new Map(
			await Promise.all(
				files.map(async ([id, path]) => [id, await readTail($, path)] as const),
			),
		);
		const ended = new Map(
			files.flatMap(([id]) => {
				const status = tails.get(id)?.status;
				return status === undefined ? [] : [[id, status] as const];
			}),
		);
		const tailed = (b: BackgroundTask) =>
			taskRow({
				...b,
				status: (isRunning(b) ? ended.get(b.id) : undefined) ?? b.status,
				last: tails.get(b.id)?.last ?? b.last,
			});
		const changed = (b: BackgroundTask) => {
			const t = tailed(b);
			return t.last !== b.last || t.status !== b.status;
		};
		if ((await read($, tasks)).some(changed)) {
			await update($, tasks, (list) => list.map(tailed));
		}
		if (ended.size > 0) {
			await endShells($);
		}
	} finally {
		tailing = false;
	}
};

type StopInput = ClassicHookInputs["Stop"];

const syncBackground = async (
	$: EngineInterface,
	list: StopInput["background_tasks"] = [],
	scheduled: StopInput["session_crons"] = [],
) => {
	const known = new Map((await read($, tasks)).map((b) => [b.id, b]));
	const t = await $.clock.now();
	// subagents already have rows of their own, from agent.spawn
	const nextTasks: BackgroundTask[] = list
		.filter((b) => b.type !== "subagent" && b.agent_type === undefined)
		.map((b) => {
			const label = line(
				b.command ??
					(b.server === undefined
						? (b.name ?? b.description)
						: `${b.server} ${b.tool ?? ""}`),
			);
			const said = line(b.description);
			const was = known.get(b.id);
			// A task known already keeps its start, its description, who began
			// it and its output; one first met here began in the turn this stop
			// ends.
			return taskRow({
				...was,
				id: b.id,
				type: b.type,
				status: b.status,
				label,
				description:
					was?.description ??
					(said === "" || said === label ? undefined : said),
				startedAt: was === undefined ? t : was.startedAt,
			});
		});
	const nextCrons: SessionCron[] = scheduled.map((c) => ({
		id: c.id,
		schedule: c.schedule,
		recurring: c.recurring,
		prompt: line(c.prompt),
	}));
	if (JSON.stringify(nextTasks) !== JSON.stringify(await read($, tasks))) {
		await update($, tasks, () => nextTasks);
	}
	if (JSON.stringify(nextCrons) !== JSON.stringify(await read($, crons))) {
		await update($, crons, () => nextCrons);
	}
	await endShells($);
};

const discover = async ($: EngineInterface, id: string, model: string) => {
	if ((await read($, agents)).some((a) => a.id === id)) {
		return;
	}
	const info = (await $.agent.list()).find((a) => a.id === id);
	if (info === undefined) {
		return;
	}
	const row: AgentRow = {
		id,
		label: clip(info.name ?? info.type),
		model: short(model),
		description: info.description,
		startedAt: await $.clock.now(),
		status: "running",
		listed: true,
		...(info.name === undefined ? {} : { name: info.name }),
	};
	await update($, agents, (list) =>
		list.some((a) => a.id === id)
			? list
			: [...list, { ...row, look: lookFor(id, list) }],
	);
	await update($, now, () => row.startedAt);
};

// the main agent's runs; a subagent's carry its id and close with its turn
const isMainRun = (r: SkillRun) => r.agentId === undefined;

const patchOpen = async ($: EngineInterface, fn: (r: SkillRun) => SkillRun) => {
	const list = await read($, skillRuns);
	const at = list.findLastIndex(isMainRun);
	const last = list[at];
	if (
		last !== undefined &&
		isOpenRun(last) &&
		JSON.stringify(fn(last)) !== JSON.stringify(last)
	) {
		await update($, skillRuns, (l) =>
			l.map((r, i) => (i === at ? fn(last) : r)),
		);
	}
};

// a skill a subagent loads joins that agent's open run, or opens one
const openAgentRun = async ($: EngineInterface, id: string, skill: string) => {
	const open = (r: SkillRun) => r.agentId === id && isOpenRun(r);
	const was = (await read($, skillRuns)).find(open);
	if (was !== undefined) {
		if (!was.skills.includes(skill)) {
			await update($, skillRuns, (l) =>
				l.map((r) => (open(r) ? { ...r, skills: [...r.skills, skill] } : r)),
			);
		}
		return;
	}
	const row = (await read($, agents)).find((a) => a.id === id);
	const run: SkillRun = {
		skills: [skill],
		model: row?.model ?? "",
		startedAt: await $.clock.now(),
		agent: row?.label ?? id.slice(0, 8),
		agentId: id,
	};
	await addRun($, run);
};

const closeAgentRuns = async (
	$: EngineInterface,
	ids: string[],
	result: SkillRun["result"],
) => {
	const hit = (r: SkillRun) =>
		r.agentId !== undefined && ids.includes(r.agentId) && isOpenRun(r);
	if ((await read($, skillRuns)).some(hit)) {
		const endedAt = await $.clock.now();
		await update($, skillRuns, (l) =>
			l.map((r) => (hit(r) ? { ...r, endedAt, result } : r)),
		);
	}
};

const openRun = async (
	$: EngineInterface,
	skills: string[],
	model: string,
	effort?: string,
) => {
	if (isOpenRun((await read($, skillRuns)).findLast(isMainRun))) {
		await patchOpen($, (r) => ({ ...r, skills }));
		return;
	}
	const run: SkillRun = {
		skills,
		model,
		...(effort === undefined ? {} : { effort }),
		startedAt: await $.clock.now(),
	};
	await addRun($, run);
};

const isPaneShown = async ($: EngineInterface) =>
	(await $.ui.panes()).some((p) => p.id === PANE && p.isShown);

const setShown = async ($: EngineInterface, isShown: boolean) => {
	if ((await read($, paneShown)) !== isShown) {
		await update($, paneShown, () => isShown);
	}
};

const syncChord = async ($: EngineInterface) => {
	const bound = await boundKeys($);
	const keyOf = (action: string) =>
		bound.find(([, a]) => a === action)?.[0] ?? "";
	const key = keyOf(`command:${PANE}`);
	if ((await read($, chord)) !== key) {
		await update($, chord, () => key);
	}
	const tabKeys = [keyOf("pane:previous"), keyOf("pane:next")]
		.filter(Boolean)
		.join(" ");
	if ((await read($, tabs)) !== tabKeys) {
		await update($, tabs, () => tabKeys);
	}
	const hide = keyOf("command:panes");
	if ((await read($, hideKey)) !== hide) {
		await update($, hideKey, () => hide);
	}
	return key;
};

// The pane is opened with its fill: the theme's, as C holds it now. An open
// of one already open sets its fill anew and leaves it where it is.
const openPane = ($: EngineInterface) =>
	$.ui.open({
		id: PANE,
		title: "summary",
		columns: 60,
		backgroundColor: C.bg,
	});

// The themes a line each, the one worn marked. Its first line names a theme
// to try, the one after the worn: a placeholder in angle brackets can be
// drawn as a tag, or as its escape.
const themeList = (worn: ThemeName) => {
	const names = Object.keys(THEMES);
	const other = names[(names.indexOf(worn) + 1) % names.length];
	return [
		`Themes of the summary pane, ● the one worn. Wear another: /${PANE} theme ${other}`,
		...Object.entries(THEMES).map(
			([name, { title }]) =>
				`${name === worn ? "●" : " "} ${name.padEnd(11)} ${title}`,
		),
	].join("\n");
};

// `/summary theme`, or `/summary theme list`: the list. With a name, the pane
// wears that theme from now on, in this session and those to come.
const pickTheme = async ($: EngineInterface, name: string) => {
	const worn = themeOf(await read($, theme));
	if (name === "" || name === "list") {
		return themeList(worn);
	}
	if (!isTheme(name)) {
		return `No theme "${name}".\n${themeList(worn)}`;
	}
	wear(name);
	if (name !== worn) {
		await update($, theme, () => name);
	}
	// kept for the next session; this one wears it either way
	await $.store.set(THEME_KEY, name).catch(() => undefined);
	if ((await $.ui.panes()).some((p) => p.id === PANE)) {
		await openPane($);
	}
	return `summary theme: ${name} (${THEMES[name].title})`;
};

// Shown: close. Open behind another pane's tab: the engine only retitles an
// open id, while a newly opened pane becomes the shown tab, so reopen it.
const toggle = async ($: EngineInterface, root: string | undefined) => {
	const pane = (await $.ui.panes()).find((p) => p.id === PANE);
	if (pane?.isShown) {
		await $.ui.close({ id: PANE });
		await setShown($, false);
		return false;
	}
	if (pane !== undefined) {
		await $.ui.close({ id: PANE });
	}
	await openPane($);
	await setShown($, true);
	await syncChord($);
	await refreshGit($, root);
	return true;
};

const hintOf = (key: string) => key || `/${PANE}`;

const usage = (key: string, tabKeys: string, hide: string) =>
	[
		`/${PANE}  open or close the summary pane${key === "" ? "" : ` (${key})`}`,
		`/panes  hide or show every mod pane at once${hide === "" ? "" : ` (${hide})`}`,
		`/${PANE} theme [name]  list the color themes, or wear one`,
		`/${PANE} help  this help`,
		...(tabKeys === "" ? [] : [`${tabKeys}  previous/next pane tab`]),
		...(key !== "" && tabKeys !== "" && hide !== ""
			? []
			: [
					"",
					'Shortcuts are not registered by the mod. Ask Claude "set up shortcuts per the summary mod README",',
					"or add them to ~/.claude/keybindings.json yourself, merging into the existing blocks:",
					...(key === ""
						? [
								`  "Chat":   "ctrl+x s": "command:${PANE}"   open/close the pane`,
							]
						: []),
					...(hide === ""
						? [
								'  "Chat":   "ctrl+x h": "command:panes"   hide/show every mod pane',
							]
						: []),
					...(tabKeys === ""
						? [
								'  "Global": "ctrl+<": "pane:previous", "ctrl+>": "pane:next"   pane tabs',
								'            also "ctrl+shift+," / "ctrl+shift+." if your terminal sends those',
							]
						: []),
					"Any other key works too; the hints follow the key you bind.",
				]),
	].join("\n");

const boundKeys = async ($: EngineInterface) => {
	try {
		const { bindings = [] } = JSON.parse(
			await $.fs.read(`${await $.env.get("HOME")}/.claude/keybindings.json`),
		) as {
			bindings?: { context?: string; bindings?: Record<string, unknown> }[];
		};
		return bindings.flatMap((b) => Object.entries(b.bindings ?? {}));
	} catch {
		return [];
	}
};

// a teammate (--agent-id) or an agent started in a side pane (--agent <name>),
// not --agents, which only defines agents for the session
const isSideAgent = async ($: EngineInterface) =>
	/\s--agent(-id)?[\s=]/.test(
		(
			await $.process
				.run(["sh", "-c", "ps -o args= -p $PPID"], { timeoutMs: 5_000 })
				.catch(() => undefined)
		)?.stdout ?? "",
	);

export const register: Register = (on) => {
	let loaded: string[] = [];
	let worked = false;
	let ask = "";
	let draining = false;
	let tick = 0;
	// the critters' frame at the last tick
	let lastFrame = 0;
	let root: string | undefined;
	const rain = newRain();
	// the tokens the last main model call took
	let stepTokens = 0;
	// The hint line's isWorking, the engine's own word on a running turn;
	// undefined until the line draws after a (re)load.
	let hintWorking: boolean | undefined;
	// the pane window's first tree row as last drawn
	let paneTop = 0;
	// the commands list's first row in the tree as the pane last drew it
	let historyTop: number | undefined;
	// the lists' rows in the tree as the pane last drew it
	let areas: Area[] = [];
	// the rows it drew without the blank ones that fill the pane
	let drawnRows = 0;
	// the agents' cards in the tree as the pane last drew it
	let cards: Cards = { fromEnd: 0, rows: 0, perRow: 1 };

	on("session.start", async ($, e, next) => {
		// the theme picked in an earlier session, before the pane opens in it
		const kept = themeOf(await $.store.get(THEME_KEY).catch(() => undefined));
		if ((await read($, theme)) !== kept) {
			await update($, theme, () => kept);
		}
		wear(kept);
		const key = await syncChord($);
		const top = await $.process
			.run(["git", "rev-parse", "--show-toplevel"], { timeoutMs: 5_000 })
			.catch(() => undefined);
		root = top?.exitCode === 0 ? top.stdout.trim() : undefined;
		await refreshGit($, root);
		void refreshPr($, root);
		void refreshRtk($, root);
		if (e.isInteractive && !(await read($, autoOpened))) {
			await update($, autoOpened, () => true);
			if (!(await isSideAgent($))) {
				await openPane($);
			}
		}
		await setShown($, await isPaneShown($));
		$.clock.every(100, async () => {
			// a render hook only reads, so the hint line's word lands here
			if (
				hintWorking !== undefined &&
				hintWorking !== (await read($, working)) > 0
			) {
				const t = await $.clock.now();
				await update($, working, () => (hintWorking ? t : 0));
			}
			// a click on another pane's tab hides this one without an event
			await setShown($, await isPaneShown($));
			if (!(await read($, paneShown))) {
				return;
			}
			tick++;
			const list = await read($, agents);
			const busy = isBusy(
				list,
				await read($, skillRuns),
				await read($, recent),
			);
			const since = await read($, working);
			const running = list.filter((a) => a.status === "running");
			rain.pace = rainSpeed(
				[
					...(since > 0 ? [await read($, mainModel)] : []),
					...running.map((a) => a.model),
				],
				running.length,
				stepTokens,
			);
			// A turn alone redraws as the main agent's critter steps. Background
			// work redraws five times a second, idle too, so that its spinner is
			// seen to turn: every other frame of the ones a busy pane draws.
			const every = (await read($, tasks)).some(isRunning) ? BG_TICKS : 100;
			const frame = Math.floor((await $.clock.now()) / FRAME_MS);
			const isStep = since > 0 && frame !== lastFrame;
			lastFrame = frame;
			if (busy || isStep || tick % every === 0) {
				$.ui.invalidate("ui.render");
			}
		});
		// The rain repaints its Raster in place: a redraw of the whole pane folds
		// to one per 100 ms, a blit runs at the surface's frame rate.
		$.clock.every(RAIN_MS, async () => {
			if (rain.columns === 0 || !(await read($, paneShown))) {
				return;
			}
			const now = await $.clock.now();
			rain.t += Math.min(now - rain.at, 1000) * rain.pace;
			rain.at = now;
			// idle, the rain clock stands still and only the message moves
			if (rain.pace === 0) {
				if (!rain.wasIdle) {
					rain.wasIdle = true;
					rain.idleSince = now;
				}
				const message = rainMessage(rain.columns, rain.idleSince, now);
				if (message === rain.lastMessage) {
					return;
				}
				rain.lastMessage = message;
				await $.ui
					.blit({
						requestId: PANE,
						key: RAIN,
						cells: rainCells(rain.t, rain.columns, RAIN_ROWS, message),
					})
					.catch(() => undefined);
				return;
			}
			rain.wasIdle = false;
			rain.lastMessage = "";
			await $.ui
				.blit({
					requestId: PANE,
					key: RAIN,
					cells: rainCells(rain.t, rain.columns, RAIN_ROWS),
				})
				.catch(() => undefined);
		});
		$.clock.every(1500, async () => {
			const item = (await read($, recent)).find((w) => w.text === undefined);
			if (draining || item === undefined) {
				return;
			}
			draining = true;
			try {
				const text = await summarize($, item.ask ?? "", item.answer ?? "");
				await update($, recent, (list) =>
					list.map(({ ask: _ask, answer: _answer, ...w }) =>
						w.id === item.id ? { ...w, text } : w,
					),
				);
			} finally {
				draining = false;
			}
		});
		// commits and pushes from another terminal show up too
		$.clock.every(GIT_MS, async () => {
			if (await read($, paneShown)) {
				await refreshGit($, root);
			}
		});
		// the output lines of background work, and the closing line of work that
		// is over, while the pane shows them: idle too, and after a reload for
		// tasks the state still holds as running
		$.clock.every(TAIL_MS, async () => {
			if (await read($, paneShown)) {
				await refreshTails($);
			}
		});
		$.clock.every(1000, async () => {
			const t = await $.clock.now();
			if ((await read($, agents)).some((a) => isGone(a, t))) {
				await update($, agents, (list) => list.filter((a) => !isGone(a, t)));
				await scrollAgents($, cards.perRow, 0);
			}
			const rows = await read($, agents);
			if (!rows.some(isLive)) {
				return;
			}
			const live = new Map(
				(await $.agent.list()).map((a) => [a.id, STATUS[a.status]]),
			);
			if (rows.some((a) => sync(a, live.get(a.id), t) !== a)) {
				await update($, agents, (list) =>
					list.map((a) => sync(a, live.get(a.id), t)),
				);
			}
			if ((await read($, agents)).some((a) => a.status === "running")) {
				await update($, now, () => t);
			}
		});

		await $.command.register({
			name: PANE,
			description: `Open or close the summary pane${key === "" ? "" : ` (${key})`} · help: usage · theme: colors`,
			argumentHint: "[help | theme [name]]",
			immediate: true,
		});

		const started = await next(e);
		// Every mod with a pane registers /panes after next: the innermost one,
		// whose code after next runs first, holds it and the rest are refused.
		const hide = await read($, hideKey);
		await $.command
			.register({
				name: "panes",
				description: `Hide or show every mod pane at once${hide === "" ? "" : ` (${hide})`}`,
				immediate: true,
			})
			.catch(() => undefined);
		return started;
	});

	on("agent.spawn", async ($, e, next) => {
		const ran = await next(e);
		if (ran.agentId === undefined) {
			return ran;
		}
		const row: AgentRow = {
			id: ran.agentId,
			label: clip(e.name ?? e.subagentType),
			model: short(ran.model),
			description: e.description,
			startedAt: await $.clock.now(),
			status: "running",
			...(e.name === undefined ? {} : { name: e.name }),
		};
		await update($, agents, (list) => {
			const rest = list.filter((a) => a.id !== row.id);
			// one resumed keeps its look, whoever has left since it got it
			const was = list.find((a) => a.id === row.id);
			return [...rest, { ...row, look: was?.look ?? lookFor(row.id, rest) }];
		});
		await update($, now, () => row.startedAt);

		return ran;
	}).catch((_, e, next) => next(e));

	on("turn.step", async function* ($, e, next) {
		if (e.agentId !== undefined) {
			await discover($, e.agentId, e.model);
			return yield* next(e);
		}
		const effort = e.effort === undefined ? undefined : String(e.effort);
		if (loaded.length > 0) {
			await openRun($, [...loaded], short(e.model), effort);
		}
		const step = yield* next(e);
		if (step.usage !== null) {
			stepTokens = totalTokens(step.usage);
		}
		const answered = short(step.usage?.model ?? e.model);
		if (loaded.length > 0) {
			await patchOpen($, (r) => ({ ...r, model: answered }));
		}
		const tag = [answered, effort].filter((v) => v !== undefined).join(" · ");
		if ((await read($, mainModel)) !== tag) {
			await update($, mainModel, () => tag);
		}

		return step;
	});

	on("tool.call", { tool: "Skill" }, async ($, e, next) => {
		const ran = await next(e);
		if (ran.deny !== undefined || ran.isError === true) {
			return ran;
		}
		if (e.agentId === undefined) {
			loaded = [...new Set([...loaded, e.skill])];
		} else {
			await openAgentRun($, e.agentId, e.skill);
		}

		return ran;
	}).catch((_, e, next) => next(e));

	on("tool.call", async ($, e, next) => {
		const tool = String(e.tool);
		const id = e.agentId;
		worked ||= id === undefined;
		const server = await startMcp(
			$,
			tool,
			id,
			"name" in e ? e.name : undefined,
		);
		const [, ran] = await Promise.all([
			id === undefined
				? noteTool($, tool)
				: tool === "SubagentHandback"
					? undefined
					: patch($, id, (a) =>
							a.status === "running" && a.tool === tool
								? undefined
								: { ...a, status: "running", tool },
						),
			next(e),
		]);
		if (server !== undefined) {
			await endMcp($, server, ran);
		}

		return ran;
	}).catch((_, e, next) => next(e));

	// every command goes to the history, a subagent's under its label; a shell
	// left running shows at once
	on("tool.call", { tool: "Bash" }, async ($, e, next) => {
		const id = e.agentId;
		const startedAt = await $.clock.now();
		const agent =
			id === undefined
				? undefined
				: ((await read($, agents)).find((a) => a.id === id)?.label ??
					id.slice(0, 8));
		await startCommand($, {
			id: e.tool_use_id,
			command: oneRow(e.command),
			...(agent === undefined ? {} : { agent }),
			startedAt,
		});
		const ran = await next(e);
		const done = ran.isError === true ? undefined : ran.result;
		const shell = done?.backgroundTaskId;
		await endCommand($, e.tool_use_id, ran, shell);
		if (shell !== undefined) {
			const label = line(e.command);
			const said = line(e.description ?? "");
			// its time counts from the command's start: one sent to the background
			// later (a timeout, ctrl+b) had run until then
			const row = taskRow({
				id: shell,
				type: "shell",
				status: "running",
				label,
				description: said === "" || said === label ? undefined : said,
				agent,
				startedAt,
				output: done?.backgroundOutputPath,
			});
			await update($, tasks, (list) =>
				list.some((b) => b.id === shell) ? list : [...list, row],
			);
		}
		if (ran.deny === undefined && PR_CHANGE.test(e.command)) {
			void refreshPr($, root, true);
		}

		return ran;
	}).catch((_, e, next) => next(e));

	on("tool.call", { tool: "TaskStop" }, async ($, e, next) => {
		const ran = await next(e);
		const task = e.task_id ?? e.shell_id;
		if (ran.deny !== undefined || task === undefined) {
			return ran;
		}
		// The engine holds no such task: it was over before the stop, and no
		// other way told the mod. Any other error leaves the task as it was.
		if (ran.isError === true) {
			if (isUnknownTask(ran, task)) {
				await dropTask($, task);
			}
			return ran;
		}
		const t = await $.clock.now();
		await dropTask($, task);
		const hit = (a: AgentRow) =>
			a.status !== "killed" && (a.id === task || a.name === task);
		const stopped = (await read($, agents)).filter(hit).map((a) => a.id);
		if (stopped.length > 0) {
			await closeAgentRuns($, stopped, "aborted");
			await update($, agents, (list) =>
				list.map((a) =>
					hit(a) ? { ...a, status: "killed", endedAt: end(a, t) } : a,
				),
			);
		}

		return ran;
	}).catch((_, e, next) => next(e));

	on("turn.complete", async ($, e, next) => {
		const id = e.agentId;
		if (id !== undefined && !(await $.agent.list()).some((a) => a.id === id)) {
			const endedAt = await $.clock.now();
			await patch($, id, (a) =>
				isLive(a) && !a.listed
					? { ...a, status: TURN_END[e.reason], endedAt }
					: undefined,
			);
		}
		if (id !== undefined) {
			await closeAgentRuns($, [id], RUN_END[e.reason]);
			// what answered, or what it was started on when nothing did
			const model =
				e.usage === undefined
					? (await read($, agents)).find((a) => a.id === id)?.model
					: short(e.usage.model);
			const mark: TurnMark = {
				ms: e.durationMs,
				ok: e.reason === "answer",
				isAgent: true,
				...(model === undefined ? {} : { model }),
			};
			await update($, turns, (list) => [...list, mark].slice(-TURNS_MAX));
			await refreshGit($, root);
		}
		if (id === undefined) {
			await noteTool($, undefined);
			const [model = ""] = (await read($, mainModel)).split(" · ");
			const mark: TurnMark = {
				ms: e.durationMs,
				ok: e.reason === "answer",
				...(model === "" ? {} : { model }),
			};
			await update($, turns, (list) => [...list, mark].slice(-TURNS_MAX));
			if (loaded.length > 0) {
				const endedAt = await $.clock.now();
				await patchOpen($, (r) => ({
					...r,
					endedAt,
					result: RUN_END[e.reason],
				}));
				loaded = [];
			}
			if (worked && e.reason === "answer" && e.answer.trim() !== "") {
				const item: WorkItem = {
					id: e.turnId,
					at: await $.clock.now(),
					durationMs: e.durationMs,
					...(e.usage === undefined ? {} : { tokens: newTokens(e.usage) }),
					ask,
					answer: e.answer.slice(0, 4000),
				};
				await update($, recent, (list) =>
					[item, ...list.filter((w) => w.id !== item.id)].slice(0, KEPT),
				);
				await keepView($, "recents");
			}
			if (worked) {
				await refreshGit($, root);
			}
			worked = false;
		}
		void refreshPr($, root);
		if (id === undefined) {
			void refreshRtk($, root);
		}

		return next(e);
	});

	// A stop carries the session's background work and crons; a finished task
	// or a fired cron wakes the session, so the next stop brings the change.
	// The engine's word on a task wins over what the mod learned from its
	// output or a notification. Where a managed plugin (cc-plugin-sec-default)
	// runs first, it sends classic.* events on past a plugin's hooks, which
	// then never run: the output's closing line, task notifications and
	// TaskStop are what tell the mod a task is over there.
	on("classic.Stop", async ($, e, next) => {
		await syncBackground($, e.background_tasks, e.session_crons);
		return next(e);
	}).catch((_, e, next) => next(e));

	on("classic.SubagentStop", async ($, e, next) => {
		await syncBackground($, e.background_tasks, e.session_crons);
		return next(e);
	}).catch((_, e, next) => next(e));

	on("prompt.submit", async ($, e, next) => {
		if (e.turnId === undefined) {
			ask = e.text.slice(0, 1000);
			const name = /^\/([\w:.-]+)(?=\s|$)/.exec(e.text)?.[1];
			const isCommand =
				name !== undefined &&
				(await $.command.list()).some((c) => c.name === name);
			loaded = isCommand ? [name] : [];
		}
		if (e.origin.kind === "composer" || e.origin.kind === "bridge") {
			// one sent while a turn runs joins that turn, which keeps its card
			if (e.turnId === undefined) {
				await update($, main, (m) => ({ ...m, ask: line(e.text.trim()) }));
			}
			await update($, agents, (list) => list.filter(isLive));
			// kept past the end, the place would hide the first of the agents to
			// come
			await scrollAgents($, cards.perRow, 0);
		}
		// The main session's word that background tasks are over; a teammate's
		// go to that teammate, which leaves the output's closing line for them.
		if (e.origin.kind === "task-notification") {
			await endTasks($, new Map(notifiedEnds(e.text)));
		}

		return next(e);
	}).catch((_, e, next) => next(e));

	on("command.run", { command: PANE }, async ($, e) => {
		const [verb = "", name = ""] = e.args.trim().split(/\s+/);
		if (verb === "theme") {
			return { text: await pickTheme($, name) };
		}
		if (verb === "help") {
			return {
				text: usage(
					await syncChord($),
					await read($, tabs),
					await read($, hideKey),
				),
			};
		}
		// no text, so a "command:summary" shortcut leaves nothing in the transcript
		await toggle($, root);
		return {};
	}).catch((_, e, next) => next(e));

	// Each mod with a pane hooks /panes and the runs alternate hide and show,
	// so the mods keep in step without sharing state. A pane is a plugin's own:
	// no mod can close another's. The holder, innermost, ends the chain: below
	// it the engine prints that no hook answered.
	on("command.run", { command: "panes" }, async ($, e, next) => {
		const was = await read($, panesHidden);
		const isOpen = (await $.ui.panes()).some((p) => p.id === PANE);
		if (was === null && isOpen) {
			await $.ui.close({ id: PANE });
		}
		if (was === true && !isOpen) {
			await toggle($, root);
		}
		await update($, panesHidden, () => (was === null ? isOpen : null));
		const holder = (await $.command.list()).find(
			(c) => c.name === "panes",
		)?.plugin;
		if (holder !== $.plugin.name) {
			await next(e);
		}
		return {};
	}).catch((_, e, next) => next(e));

	on("ui.close", { id: PANE }, async ($, e, next) => {
		const closed = await next(e);
		await setShown($, false);

		return closed;
	}).catch((_, e, next) => next(e));

	// A wheel tick over a list or the agents' cards, where the pane
	// last drew them, scrolls those and keeps the pane window where it is;
	// anywhere else, or with nothing to scroll, the pane moves. At either end
	// the cards let it move too: they can fill much of the window, and held
	// there the wheel would not get past them.
	on(
		"ui.scroll",
		{ component: "Pane", requestId: PANE },
		async ($, e, next) => {
			if (e.pointer === undefined) {
				return next(e);
			}
			const { column } = e.pointer;
			// the window's row now: e.offset less e.by, unless clamped at an edge
			const last = Math.max(0, e.contentRows - e.bodyRows);
			const top = e.offset > 0 && e.offset < last ? e.offset - e.by : paneTop;
			const row = top + e.pointer.row;
			// where the tree ends but for the blank rows above the rain, of which
			// one with rows to scroll has none
			const end = e.contentRows > e.bodyRows ? e.contentRows : drawnRows;
			const cardsTop = end - cards.fromEnd;
			if (row >= cardsTop && row < cardsTop + cards.rows) {
				// a line however many rows the ticks add up to: it is a card high
				return (await scrollAgents($, cards.perRow, Math.sign(e.by)))
					? {}
					: next(e);
			}
			const area = areas.find((a) => {
				const first = "top" in a ? a.top : end - a.fromEnd;
				const [left, right] = a.columns ?? [0, Number.POSITIVE_INFINITY];
				return (
					row >= first &&
					row < first + a.rows &&
					column >= left &&
					column < right
				);
			});
			if (area !== undefined) {
				// at either end the pane moves
				return (await scrollBox($, area.box, e.by)) ? {} : next(e);
			}

			if (
				historyTop === undefined ||
				row < historyTop ||
				row >= historyTop + HISTORY_ROWS ||
				(await listedCount($)) <= HISTORY_ROWS
			) {
				return next(e);
			}
			await scrollHistory($, e.by);

			return {};
		},
	).catch((_, e, next) => next(e));

	// The hint under the prompt carries the toggle hint as dim tail text, so the
	// band above the prompt stays free.
	on("ui.render", { component: "PromptHint" }, async ($, e, next) => {
		hintWorking = e.props.isWorking;
		if (await read($, paneShown)) {
			return next(e);
		}
		const key = await read($, chord);
		const tail = [e.props.tail, key === "" ? `/${PANE}` : `${key} ${PANE}`]
			.filter(Boolean)
			.join(" · ");
		return next({ ...e, props: { ...e.props, tail } });
	});

	// the pane's agent cards already show what these rows do
	on("ui.render", { component: "AgentRow" }, async ($, e, next) =>
		(await read($, paneShown))
			? next({ ...e, props: { ...e.props, isHidden: true } })
			: next(e),
	);

	on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => {
		paneTop = e.props.scroll.offset;
		// read here, so a theme picked draws the pane again in its colors
		wear(themeOf(await read($, theme)));
		const view = paneView({
			e,
			els: $.ui.resolve(e),
			t: await $.clock.now(),
			root,
			rain,
			hint: hintOf(await read($, chord)),
			tabKeys: await read($, tabs),
			hideKey: await read($, hideKey),
			onToggle: () => toggle($, root),
			main: await read($, main),
			list: await read($, agents),
			runs: await read($, skillRuns),
			servers: await read($, mcp),
			gain: await read($, rtk),
			work: await read($, recent),
			uncommitted: await read($, dirty),
			git: await read($, repo),
			pr: await read($, pullRequest),
			tag: await read($, mainModel),
			since: await read($, working),
			background: (await read($, tasks)).filter(isRunning),
			scheduled: await read($, crons),
			marks: await read($, turns),
			commands: await read($, commands),
			historyAt: await read($, historyAt),
			onHistoryScroll: (by) => scrollHistory($, by),
			scrolls: await read($, scrollAt),
			onBoxScroll: (box, by) => scrollBox($, box, by),
			onAreas: (drawn, rows) => {
				areas = drawn;
				drawnRows = rows;
			},
			agentsAt: (await read($, scrollAt)).agents ?? 0,
			onAgentsScroll: (by, perRow) => scrollAgents($, perRow, by),
			onCards: (drawn) => {
				cards = drawn;
			},
			onHistoryTop: (row) => {
				historyTop = row;
			},
		});
		// one control character in any row and the engine draws nothing of the
		// pane: whatever a row quotes from outside leaves here without them
		return plainTree(view);
	});
};
