import type { AgentStatus, TurnCompleteReason } from "claude-code";
import type { AgentRow, BackgroundTask, SkillRun, WorkItem } from "../types";

export const STATUS: Record<AgentStatus, AgentRow["status"]> = {
	pending: "running",
	running: "running",
	waiting: "running",
	idle: "idle",
	completed: "done",
	failed: "failed",
	killed: "killed",
};

export const TURN_END: Record<TurnCompleteReason, AgentRow["status"]> = {
	answer: "done",
	aborted: "killed",
	refusal: "failed",
	error: "failed",
};

export const RUN_END: Record<TurnCompleteReason, SkillRun["result"]> = {
	answer: "done",
	aborted: "aborted",
	refusal: "failed",
	error: "failed",
};

export const isLive = (a: AgentRow) =>
	a.status === "running" || a.status === "idle";

export const end = (a: AgentRow, t: number) =>
	a.status === "running" ? t : (a.endedAt ?? t);

// how long the card of an agent that ended stays, to be seen ending
const ENDED_MS = 10_000;

// An agent whose card has shown its end long enough. A failed one stays until
// the next prompt: nothing else in the pane says it failed.
export const isGone = (a: AgentRow, t: number) =>
	!isLive(a) && a.status !== "failed" && t - end(a, t) >= ENDED_MS;

export const sync = (
	a: AgentRow,
	live: AgentRow["status"] | undefined,
	t: number,
): AgentRow => {
	if (
		!isLive(a) ||
		(live === undefined && !a.listed) ||
		(live === a.status && a.listed)
	) {
		return a;
	}
	const status = live ?? "done";
	const { tool, ...rest } = a;
	return {
		...rest,
		// one that wakes has called no tool yet: the last is its turn's before
		...(tool === undefined || (status === "running" && a.status !== "running")
			? {}
			: { tool }),
		listed: true,
		status,
		...(status === "running" ? {} : { endedAt: end(a, t) }),
	};
};

// a background task still at work; one a stop no longer lists is gone already
export const isRunning = (b: BackgroundTask) => b.status === "running";

export const isOpenRun = (r: SkillRun | undefined) =>
	r !== undefined && r.result === undefined;

export const isBusy = (list: AgentRow[], runs: SkillRun[], work: WorkItem[]) =>
	list.some((a) => a.status === "running") ||
	runs.some(isOpenRun) ||
	work.some((w) => w.text === undefined);
