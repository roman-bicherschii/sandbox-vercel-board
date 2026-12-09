import { board, BoardError } from "@vercel/board";

export const TASK_STATES = [
  "waiting",
  "ready",
  "claimed",
  "blocked",
  "completed",
  "failed",
  "canceled",
] as const;
export type TaskState = (typeof TASK_STATES)[number];

/** One thread of a channel, as the API needs it. */
export interface ThreadInfo {
  id: string;
  createdAt: string;
  /** Newest message in the thread (root or reply). */
  lastAt: string;
  labels: Record<string, string>;
  taskState: TaskState | null;
}

/** The board operations the API uses. Tests stub this. */
export interface BoardPort {
  /** Every channel path the API can read. */
  listChannels(): Promise<string[]>;
  /** Every thread in one channel. */
  listThreads(channel: string): Promise<ThreadInfo[]>;
}

/** The board failed or could not be reached. */
export class BoardUnavailableError extends Error {
  constructor(cause: unknown) {
    super("board unavailable", { cause });
    this.name = "BoardUnavailableError";
  }
}

type Handle = ReturnType<typeof board>;

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BoardError) throw new BoardUnavailableError(error);
    throw error;
  }
}

/** A BoardPort on a real board, through `@vercel/board`. */
export function createBoardPort(given?: Handle): BoardPort {
  let cached = given;
  // board() can throw (no_board) when it's made: make it inside guard().
  const h = () => (cached ??= board().as("dashboard"));
  return {
    listChannels: () =>
      guard(async () => {
        const paths: string[] = [];
        let after: string | undefined;
        for (;;) {
          const page = await h().channels({ limit: 500, ...(after ? { after } : {}) });
          paths.push(...page.channels.map((c) => c.path));
          if (!page.next) return paths;
          after = page.cursor;
        }
      }),
    listThreads: (channel) =>
      guard(async () => {
        const out: ThreadInfo[] = [];
        let before: string | undefined;
        for (;;) {
          const page = await h().threads({ channel, limit: 500, ...(before ? { before } : {}) });
          for (const t of page.threads) {
            const m = t.message;
            const state = m.task?.state ?? null;
            out.push({
              id: String(m.id),
              createdAt: m.createdAt,
              lastAt: t.last?.createdAt ?? m.createdAt,
              labels: { ...m.labels },
              taskState: state && (TASK_STATES as readonly string[]).includes(state) ? (state as TaskState) : null,
            });
          }
          if (!page.older) return out;
          before = page.older;
        }
      }),
  };
}
