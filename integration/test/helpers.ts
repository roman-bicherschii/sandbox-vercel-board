// Shared setup: a fresh in-memory board, seeded with the same fixtures as scripts/seed-board.ts,
// and the real API app on top of it. Nothing here touches a board on disk or the network.
import { board } from "@vercel/board";
import { local } from "@vercel/board/backend-local";
import { createApp } from "../../api/src/app.js";
import { createBoardPort } from "../../api/src/board-port.js";
import { seedBoard } from "../../scripts/seed-board.js";

export type Team = ReturnType<typeof board>;

export type TaskCounts = {
  open: number;
  waiting: number;
  ready: number;
  claimed: number;
  blocked: number;
  completed: number;
  failed: number;
  canceled: number;
  total: number;
};

export type Project = {
  name: string;
  channel: string;
  status: "active" | "completed";
  statusChangedAt: string | null;
  taskCounts: TaskCounts;
  updatedAt: string | null;
};

export type StatusResponse = { changed: boolean; project: Project };
export type ErrorResponse = { error: { code: string; message: string } };

export function memoryBoard(): Team {
  return board({ backend: local({ memory: true }) });
}

/** A seeded in-memory board and the API app reading it (as the `dashboard` profile, as in prod). */
export async function seededApp(opts: { seed?: boolean } = {}) {
  const team = memoryBoard();
  if (opts.seed !== false) await seedBoard(team.as("seed") as never);
  const app = createApp({ board: createBoardPort(team.as("dashboard")) });
  return { team, app, ...client(app) };
}

export function client(app: ReturnType<typeof createApp>) {
  const list = async () => {
    const res = await app.request("/api/projects");
    return { res, body: (await res.json()) as { projects: Project[] } };
  };
  const project = async (name: string) => (await list()).body.projects.find((p) => p.name === name);
  const post = async (name: string, action: "complete" | "resume", init: RequestInit = {}) => {
    const res = await app.request(`/api/projects/${name}/${action}`, { method: "POST", ...init });
    return { res, body: (await res.json()) as StatusResponse & ErrorResponse };
  };
  return { list, project, post };
}

/** Every root in a channel labeled kind=about, oldest first. */
export async function aboutRoots(team: Team, channel: string) {
  const { threads } = await team.threads({ channel, label: { kind: "about" }, limit: 500 });
  return threads
    .filter((t) => t.message.re == null)
    .sort((a, b) => Number(a.message.id) - Number(b.message.id));
}

/** The reply texts of a thread, oldest first. */
export async function replies(team: Team, id: string): Promise<string[]> {
  const t = await team.thread(id, { limit: 500 });
  return t.replies.map((m) => m.text);
}

export async function channelPaths(team: Team): Promise<string[]> {
  const { channels } = await team.channels({ limit: 500 });
  return channels.map((c) => c.path).sort();
}
