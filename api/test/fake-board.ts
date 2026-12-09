import type { BoardPort, TaskState, ThreadInfo } from "../src/board-port.js";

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
  constructor(public channels: Record<string, ThreadInfo[]> = {}) {}

  async listChannels(): Promise<string[]> {
    return Object.keys(this.channels);
  }

  async listThreads(channel: string): Promise<ThreadInfo[]> {
    return [...(this.channels[channel] ?? [])];
  }
}
