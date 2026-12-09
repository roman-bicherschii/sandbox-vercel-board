import { TASK_STATES, type BoardPort, type TaskState, type ThreadInfo } from "./board-port.js";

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

/** The project name of a channel, or null when the channel is not a project. */
export function projectName(channel: string): string | null {
  if (!channel.startsWith(PROJECT_PREFIX)) return null;
  const name = channel.slice(PROJECT_PREFIX.length);
  return name.length > 0 ? name : null;
}

export function isAboutThread(t: ThreadInfo): boolean {
  return t.labels[ABOUT_LABEL.key] === ABOUT_LABEL.value;
}

/** The marker thread: the oldest `kind=about` root, or null. */
export function findAboutThread(threads: ThreadInfo[]): ThreadInfo | null {
  let found: ThreadInfo | null = null;
  for (const t of threads) {
    if (!isAboutThread(t)) continue;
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

export function countTasks(threads: ThreadInfo[]): TaskCounts {
  const counts = Object.fromEntries(TASK_STATES.map((s) => [s, 0])) as Record<TaskState, number>;
  let total = 0;
  for (const t of threads) {
    if (!t.taskState) continue;
    counts[t.taskState] += 1;
    total += 1;
  }
  const open = OPEN_STATES.reduce((n, s) => n + counts[s], 0);
  return { open, ...counts, total };
}

function latest(dates: string[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const d of dates) {
    const ms = Date.parse(d);
    if (ms > bestMs) {
      bestMs = ms;
      best = new Date(ms).toISOString();
    }
  }
  return best;
}

/** Builds a project from its channel's threads. */
export function toProject(channel: string, threads: ThreadInfo[]): Project {
  const name = projectName(channel);
  if (name === null) throw new Error(`not a project channel: ${channel}`);
  const about = findAboutThread(threads);
  const status: ProjectStatus = about?.labels[STATUS_LABEL] === "completed" ? "completed" : "active";
  return {
    name,
    channel,
    status,
    statusChangedAt: about ? latest([about.createdAt, about.lastAt]) : null,
    taskCounts: countTasks(threads),
    updatedAt: latest(threads.flatMap((t) => [t.createdAt, t.lastAt])),
  };
}

function byName(a: Project, b: Project): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

export async function listProjects(port: BoardPort): Promise<Project[]> {
  const channels = (await port.listChannels()).filter((c) => projectName(c) !== null);
  const projects = await Promise.all(channels.map(async (c) => toProject(c, await port.listThreads(c))));
  return projects.sort(byName);
}
