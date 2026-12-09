import { LabelConflictError, type BoardPort, type TaskState, type ThreadInfo } from "../src/board-port.js";

let nextId = 1;

export function thread(partial: Partial<ThreadInfo> = {}): ThreadInfo {
  const createdAt = partial.createdAt ?? "2026-12-01T00:00:00.000Z";
  return {
    id: String(nextId++),
    createdAt,
    lastAt: partial.lastAt ?? createdAt,
    labels: {},
    taskState: null,
    ...partial,
  };
}

export function task(state: TaskState, partial: Partial<ThreadInfo> = {}): ThreadInfo {
  return thread({ ...partial, taskState: state, labels: { "board.task": state, ...partial.labels } });
}

export function about(status: string | null, partial: Partial<ThreadInfo> = {}): ThreadInfo {
  const labels: Record<string, string> = { kind: "about" };
  if (status !== null) labels.status = status;
  return thread({ ...partial, labels: { ...labels, ...partial.labels } });
}

/** An in-memory board: channel path -> its threads. */
export class FakeBoard implements BoardPort {
  /** Every write, in order, for assertions. */
  writes: Array<{ op: string; [k: string]: unknown }> = [];
  /** Runs before each conditional label write: lets a test race another writer. */
  beforeLabel: ((id: string) => void) | null = null;
  private keys = new Map<string, string>();
  private clock = Date.parse("2026-12-09T12:00:00.000Z");

  constructor(public channels: Record<string, ThreadInfo[]> = {}) {}

  private now(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  find(id: string): ThreadInfo {
    for (const threads of Object.values(this.channels)) {
      const t = threads.find((x) => x.id === id);
      if (t) return t;
    }
    throw new Error(`no thread ${id}`);
  }

  async postRoot(channel: string, input: { text: string; labels: Record<string, string>; key: string }) {
    this.writes.push({ op: "post", channel, ...input });
    const existing = this.keys.get(input.key);
    if (existing) return existing;
    const at = this.now();
    const t = thread({ createdAt: at, lastAt: at, labels: { ...input.labels } });
    (this.channels[channel] ??= []).push(t);
    this.keys.set(input.key, t.id);
    return t.id;
  }

  async setLabelIf(id: string, key: string, value: string, expected: string | null) {
    this.beforeLabel?.(id);
    const t = this.find(id);
    this.writes.push({ op: "label", id, key, value, expected });
    if ((t.labels[key] ?? null) !== expected) throw new LabelConflictError();
    t.labels[key] = value;
  }

  async reply(id: string, text: string) {
    this.writes.push({ op: "reply", id, text });
    this.find(id).lastAt = this.now();
  }

  async listChannels(): Promise<string[]> {
    return Object.keys(this.channels);
  }

  async listTaskStates(channel: string): Promise<TaskState[]> {
    return (this.channels[channel] ?? []).flatMap((t) => (t.taskState ? [t.taskState] : []));
  }

  async listThreadsLabeled(channel: string, key: string, value: string): Promise<ThreadInfo[]> {
    return (this.channels[channel] ?? []).filter((t) => t.labels[key] === value).map((t) => ({ ...t, labels: { ...t.labels } }));
  }

  async latestMessageAt(channel: string): Promise<string | null> {
    let best: string | null = null;
    for (const t of this.channels[channel] ?? []) {
      for (const d of [t.createdAt, t.lastAt]) if (!best || Date.parse(d) > Date.parse(best)) best = d;
    }
    return best;
  }
}
