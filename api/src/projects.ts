import { LabelConflictError, TASK_STATES, type BoardPort, type TaskState, type ThreadInfo } from "./board-port.js";

export const PROJECT_PREFIX = "project_";
export const ABOUT_LABEL = { key: "kind", value: "about" } as const;
export const STATUS_LABEL = "status";

export type ProjectStatus = "active" | "completed";

export type TaskCounts = Record<TaskState, number> & { open: number; total: number };

export interface Project {
  name: string;
  channel: string;
  status: ProjectStatus;
  statusChangedAt: string | null;
  taskCounts: TaskCounts;
  updatedAt: string | null;
}

const OPEN_STATES: readonly TaskState[] = ["waiting", "ready", "claimed", "blocked"];

/**
 * A project name: what the board allows after `project_` in a single channel segment
 * (`[a-z0-9][a-z0-9_-]*` for the whole segment). No `/`: nested channels aren't projects.
 */
const NAME_RE = /^[a-z0-9_-]+$/;

export function isValidProjectName(name: string): boolean {
  return NAME_RE.test(name);
}

/** The project name of a channel, or null when the channel is not a project. */
export function projectName(channel: string): string | null {
  if (!channel.startsWith(PROJECT_PREFIX)) return null;
  const name = channel.slice(PROJECT_PREFIX.length);
  return isValidProjectName(name) ? name : null;
}

/** The marker thread: the oldest `kind=about` root, or null. */
export function findAboutThread(threads: ThreadInfo[]): ThreadInfo | null {
  let found: ThreadInfo | null = null;
  for (const t of threads) {
    if (t.labels[ABOUT_LABEL.key] !== ABOUT_LABEL.value) continue;
    if (!found || compareIds(t.id, found.id) < 0) found = t;
  }
  return found;
}

function compareIds(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function countTasks(states: TaskState[]): TaskCounts {
  const counts = Object.fromEntries(TASK_STATES.map((s) => [s, 0])) as Record<TaskState, number>;
  for (const s of states) counts[s] += 1;
  const open = OPEN_STATES.reduce((n, s) => n + counts[s], 0);
  return { open, ...counts, total: states.length };
}

function latest(dates: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const d of dates) {
    if (!d) continue;
    const ms = Date.parse(d);
    if (ms > bestMs) {
      bestMs = ms;
      best = new Date(ms).toISOString();
    }
  }
  return best;
}

function statusOf(about: ThreadInfo | null): ProjectStatus {
  return about?.labels[STATUS_LABEL] === "completed" ? "completed" : "active";
}

/** What a project is built from. */
export interface ProjectData {
  abouts: ThreadInfo[];
  taskStates: TaskState[];
  latestAt: string | null;
}

export function toProject(channel: string, data: ProjectData): Project {
  const name = projectName(channel);
  if (name === null) throw new Error(`not a project channel: ${channel}`);
  const about = findAboutThread(data.abouts);
  return {
    name,
    channel,
    status: statusOf(about),
    statusChangedAt: about ? latest([about.createdAt, about.lastAt]) : null,
    taskCounts: countTasks(data.taskStates),
    updatedAt: latest([data.latestAt, ...data.abouts.flatMap((a) => [a.createdAt, a.lastAt])]),
  };
}

function listAbouts(port: BoardPort, channel: string): Promise<ThreadInfo[]> {
  return port.listThreadsLabeled(channel, ABOUT_LABEL.key, ABOUT_LABEL.value);
}

export async function loadProject(port: BoardPort, channel: string, abouts?: ThreadInfo[]): Promise<Project> {
  const [a, taskStates, latestAt] = await Promise.all([
    abouts ?? listAbouts(port, channel),
    port.listTaskStates(channel),
    port.latestMessageAt(channel),
  ]);
  return toProject(channel, { abouts: a, taskStates, latestAt });
}

function byName(a: Project, b: Project): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

export async function listProjects(port: BoardPort): Promise<Project[]> {
  const channels = (await port.listChannels()).filter((c) => projectName(c) !== null);
  const projects = await Promise.all(channels.map((c) => loadProject(port, c)));
  return projects.sort(byName);
}

/** No channel `project_<name>`. */
export class ProjectNotFoundError extends Error {
  constructor(public readonly projectName: string) {
    super(`No project named "${projectName}".`);
    this.name = "ProjectNotFoundError";
  }
}

/** The status kept changing under us. */
export class StatusConflictError extends Error {
  constructor() {
    super("The project's status changed while saving. Try again.");
    this.name = "StatusConflictError";
  }
}

export const STATUS_ATTEMPTS = 3;
export const ABOUT_TEXT = "About this project. Status is kept in this thread's labels.";

/** Idempotency key of a project's about thread: one per channel. */
export function aboutKey(channel: string): string {
  return `project-about:${channel}`;
}

/**
 * Sets a project's status. Idempotent: `changed` is false when it already had `target`.
 * Writes conditionally; when another writer wins, reads again and decides again.
 */
export async function setProjectStatus(
  port: BoardPort,
  name: string,
  target: ProjectStatus,
): Promise<{ changed: boolean; project: Project }> {
  const channel = PROJECT_PREFIX + name;
  // Check the name first: a name the board can't hold is 404, and never reaches the board.
  if (!isValidProjectName(name) || !(await port.listChannels()).includes(channel)) {
    throw new ProjectNotFoundError(name);
  }

  for (let attempt = 0; attempt < STATUS_ATTEMPTS; attempt++) {
    const abouts = await listAbouts(port, channel);
    const about = findAboutThread(abouts);
    if (statusOf(about) === target) {
      return { changed: false, project: await loadProject(port, channel, abouts) };
    }

    let aboutId = about?.id;
    let expected: string | null = about?.labels[STATUS_LABEL] ?? null;
    if (!aboutId) {
      aboutId = await port.postRoot(channel, {
        text: ABOUT_TEXT,
        labels: { [ABOUT_LABEL.key]: ABOUT_LABEL.value },
        key: aboutKey(channel),
      });
      expected = null;
    }

    try {
      await port.setLabelIf(aboutId, STATUS_LABEL, target, expected);
    } catch (error) {
      if (error instanceof LabelConflictError) continue;
      throw error;
    }

    try {
      await port.reply(aboutId, `Marked ${target}.`);
    } catch (error) {
      // The status is saved; the log line is best-effort.
      console.error("could not log status change:", error);
    }
    return { changed: true, project: await loadProject(port, channel) };
  }
  throw new StatusConflictError();
}
