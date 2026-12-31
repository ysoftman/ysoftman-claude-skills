export type AgentRow = {
	id: string;
	label: string;
	name?: string;
	model: string;
	description: string;
	startedAt: number;
	endedAt?: number;
	status: "running" | "idle" | "done" | "failed" | "killed";
	tool?: string;
	listed?: boolean;
	// what it looks like in the agents section: its critter's index + 10 * its
	// color's, color 0 the critter's own; absent on a row stored before agents
	// had one
	look?: number;
};

// what the main agent's card says of it, beside what the pane knows already
export type MainAgent = {
	// the first line of the last prompt a person sent
	ask: string;
	// the tool the turn in progress called last
	tool?: string;
};

export type WorkItem = {
	id: string;
	at: number;
	durationMs: number;
	tokens?: number;
	text?: string;
	ask?: string;
	answer?: string;
};

export type SkillRun = {
	skills: string[];
	model: string;
	effort?: string;
	startedAt: number;
	endedAt?: number;
	result?: "done" | "failed" | "aborted";
	// the subagent that loaded them, by its row's label and its id; absent for
	// the main agent
	agent?: string;
	agentId?: string;
};

// work left running in the background: a shell, a monitor, a workflow
export type BackgroundTask = {
	id: string;
	type: string;
	status: string;
	label: string;
	// what it is for in its caller's words, when they say more than the label
	description?: string;
	// the subagent that began it, by its row's label; absent for the main agent
	agent?: string;
	// when it began as far as the mod saw; absent on a value stored before the
	// mod timed its tasks
	startedAt?: number;
	// the file its output goes to, when the engine named one
	output?: string;
	// the last line read from that file
	last?: string;
};

export type SessionCron = {
	id: string;
	schedule: string;
	recurring: boolean;
	prompt: string;
};

export type Commit = {
	hash: string;
	at: number;
	subject: string;
};

export type RepoState = {
	branch?: string;
	upstream?: string;
	ahead: number;
	behind: number;
	commits: Commit[];
};

export type PullRequest = {
	branch: string;
	number: number;
	url: string;
	isDraft: boolean;
	review: "approved" | "changes" | "pending";
	ci?: "success" | "failure" | "pending";
	unresolved: number;
};

export type TurnMark = {
	ms: number;
	ok: boolean;
	// what its last call answered with; absent from one stored before the bars
	// had colors by model
	model?: string;
	// a subagent's; the main card's time is the last one without it
	isAgent?: true;
};

// a Bash command Claude ran; result is absent while it runs
export type CommandRun = {
	id: string;
	command: string;
	// the subagent that ran it, by its row's label; absent for the main agent
	agent?: string;
	startedAt: number;
	endedAt?: number;
	// bg: it left a shell running in the background
	result?: "ok" | "failed" | "denied" | "bg";
	// that shell's task id, while the tasks list still runs it: its row is
	// then drawn with the background work, above the list
	shell?: string;
};

// an MCP server Claude or its subagents called, as of its latest call
export type McpServer = {
	server: string;
	tool: string;
	calls: number;
	running: number;
	at: number;
	agent?: string;
	result?: "ok" | "failed" | "denied";
};

// what rtk saved: tokens, their share of the input, and the commands it ran on
export type RtkGain = {
	saved: number;
	pct: number;
	commands: number;
};

// a command rtk saved tokens on, in all its runs
export type RtkCommand = {
	// without the rtk before it, cut by rtk itself when long
	name: string;
	// as rtk writes it: 135.8M
	saved: string;
	pct: number;
	count: number;
};

// rtk's savings over every project and in this one; null without rtk
export type RtkState = {
	all: RtkGain;
	project: RtkGain;
	// over every project, the most saved first; absent while rtk lists none and
	// from a value stored before the box had the list
	commands?: RtkCommand[];
} | null;

declare module "claude-code" {
	interface PluginState {
		summary: {
			agents: AgentRow[];
			main: MainAgent;
			now: number;
			recent: WorkItem[];
			dirty: number;
			runs: SkillRun[];
			model: string;
			shown: boolean;
			chord: string;
			tabs: string;
			hideKey: string;
			panesHidden: boolean | null;
			working: number;
			tasks: BackgroundTask[];
			crons: SessionCron[];
			turns: TurnMark[];
			repo: RepoState;
			pr: PullRequest | null;
			autoOpened: boolean;
			commands: CommandRun[];
			historyAt: number;
			// a value stored while background work had a box of its own also
			// holds tasks, which nothing reads; one stored before the agents'
			// cards scrolled has no agents, their first line shown
			scrollAt: {
				crons: number;
				mcp: number;
				agents?: number;
				recents?: number;
				git?: number;
				skills?: number;
				rtk?: number;
			};
			mcp: McpServer[];
			rtk: RtkState;
			// the theme the pane wears, a name in the mod's THEMES; one stored
			// before the pane had themes holds none, which is the default's
			theme: string;
		};
	}
}
