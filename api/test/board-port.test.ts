import { BoardError } from "@vercel/board";
import { describe, expect, it } from "vitest";
import { BoardUnavailableError, createBoardPort } from "../src/board-port.js";

function msg(id: string, extra: Record<string, unknown> = {}) {
  return { id, createdAt: `2026-12-0${id}T00:00:00.000Z`, labels: {}, ...extra };
}

describe("createBoardPort", () => {
  it("pages through channels", async () => {
    const calls: unknown[] = [];
    const handle = {
      channels: async (q: { after?: string }) => {
        calls.push(q.after);
        return q.after
          ? { channels: [{ path: "project_b" }], cursor: "2", next: null }
          : { channels: [{ path: "team" }, { path: "project_a" }], cursor: "1", next: "more" };
      },
    };
    const port = createBoardPort(handle as any);
    expect(await port.listChannels()).toEqual(["team", "project_a", "project_b"]);
    expect(calls).toEqual([undefined, "1"]);
  });

  it("pages through threads and maps them", async () => {
    const handle = {
      threads: async (q: { channel: string; before?: string }) =>
        q.before
          ? { threads: [{ message: msg("1", { labels: { kind: "about" } }), replies: 0, last: null }], older: null }
          : {
              threads: [
                {
                  message: msg("2", { task: { state: "ready" }, labels: { "board.task": "ready" } }),
                  replies: 1,
                  last: { createdAt: "2026-12-05T00:00:00.000Z" },
                },
              ],
              older: "old",
            },
    };
    const port = createBoardPort(handle as any);
    expect(await port.listThreads("project_a")).toEqual([
      {
        id: "2",
        createdAt: "2026-12-02T00:00:00.000Z",
        lastAt: "2026-12-05T00:00:00.000Z",
        labels: { "board.task": "ready" },
        taskState: "ready",
      },
      { id: "1", createdAt: "2026-12-01T00:00:00.000Z", lastAt: "2026-12-01T00:00:00.000Z", labels: { kind: "about" }, taskState: null },
    ]);
  });

  it("wraps board errors as BoardUnavailableError", async () => {
    const handle = {
      channels: async () => {
        throw new BoardError("unreachable", "down", 502);
      },
    };
    await expect(createBoardPort(handle as any).listChannels()).rejects.toBeInstanceOf(BoardUnavailableError);
  });
});
