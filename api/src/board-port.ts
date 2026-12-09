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
  /** The state of every task in one channel (all states, every page). */
  listTaskStates(channel: string): Promise<TaskState[]>;
  /** Every root in one channel labeled `key=value`, whoever posted it (every page). */
  listThreadsLabeled(channel: string, key: string, value: string): Promise<ThreadInfo[]>;
  /** When the channel's newest message was posted, or null for an empty channel. */
  latestMessageAt(channel: string): Promise<string | null>;
  /**
   * Posts a root in `channel`, idempotent on `key` (the same key answers the post that landed).
   * Answers the new root's ID.
   */
  postRoot(channel: string, input: { text: string; labels: Record<string, string>; key: string }): Promise<string>;
  /**
   * Sets one label on a message, only if it now has the value `expected` (null: unset).
   * Throws LabelConflictError when it doesn't.
   */
  setLabelIf(id: string, key: string, value: string, expected: string | null): Promise<void>;
  /** Replies in a thread. */
  reply(id: string, text: string): Promise<void>;
}

/** A conditional label write lost: the label was not what the caller expected. */
export class LabelConflictError extends Error {
  constructor(cause?: unknown) {
    super("label conflict", { cause });
    this.name = "LabelConflictError";
  }
}

/** The board failed or could not be reached. */
export class BoardUnavailableError extends Error {
  constructor(cause: unknown) {
    super("board unavailable", { cause });
    this.name = "BoardUnavailableError";
  }
}

type Handle = ReturnType<typeof board>;

const TASK_PAGE = 500;

function toTaskState(state: string | undefined | null): TaskState | null {
  return state && (TASK_STATES as readonly string[]).includes(state) ? (state as TaskState) : null;
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof BoardError) {
      if (error.code === "label_conflict") throw new LabelConflictError(error);
      throw new BoardUnavailableError(error);
    }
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
    listTaskStates: (channel) =>
      guard(async () => {
        const states: TaskState[] = [];
        let after: string | undefined;
        for (;;) {
          const page = await h().tasks.list({ channel, state: "all", limit: TASK_PAGE, ...(after ? { after } : {}) });
          for (const t of page.tasks) {
            const state = toTaskState(t.message.task?.state);
            if (state) states.push(state);
          }
          // A board may answer fewer than asked before the end, so only an empty page ends the list.
          // A cursor that doesn't move would loop forever.
          if (page.tasks.length === 0 || !page.cursor || page.cursor === after) return states;
          after = page.cursor;
        }
      }),
    listThreadsLabeled: (channel, key, value) =>
      guard(async () => {
        const out: ThreadInfo[] = [];
        let before: string | undefined;
        for (;;) {
          const page = await h().threads({
            channel,
            label: { [key]: value },
            limit: 500,
            ...(before ? { before } : {}),
          });
          for (const t of page.threads) {
            const m = t.message;
            // The label filter matches a reply by its root's labels too: keep roots only, once.
            if (m.re != null || out.some((o) => o.id === String(m.id))) continue;
            out.push({
              id: String(m.id),
              createdAt: m.createdAt,
              lastAt: t.last?.createdAt ?? m.createdAt,
              labels: { ...m.labels },
              taskState: toTaskState(m.task?.state),
            });
          }
          if (!page.older) return out;
          before = page.older;
        }
      }),
    latestMessageAt: (channel) =>
      guard(async () => {
        const page = await h().channel(channel).messages({ limit: 1 });
        return page.messages.at(-1)?.createdAt ?? null;
      }),
    postRoot: (channel, { text, labels, key }) =>
      guard(async () => String((await h().post(channel, { text, labels, id: key })).id)),
    setLabelIf: (id, key, value, expected) =>
      guard(async () => {
        await h().label(id, { set: { [key]: value }, if: { [key]: expected } });
      }),
    reply: (id, text) =>
      guard(async () => {
        await h().reply(id, text);
      }),
  };
}
