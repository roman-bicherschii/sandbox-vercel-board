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

  it("counts tasks across pages until an empty page (60 tasks, board caps pages at 25)", async () => {
    const all = [
      ...Array.from({ length: 40 }, () => "ready"),
      ...Array.from({ length: 15 }, () => "completed"),
      ...Array.from({ length: 5 }, () => "blocked"),
    ];
    const queries: any[] = [];
    const handle = {
      tasks: {
        list: async (q: { channel: string; state: string; limit: number; after?: string }) => {
          queries.push(q);
          const start = q.after ? Number(q.after) : 0;
          const slice = all.slice(start, start + 25); // the board caps the page below our limit
          return {
            tasks: slice.map((state, i) => ({ message: msg(String(start + i), { task: { state } }) })),
            cursor: String(start + slice.length),
          };
        },
      },
    };
    const states = await createBoardPort(handle as any).listTaskStates("project_many");
    expect(states).toHaveLength(60);
    expect(states.filter((s) => s === "ready")).toHaveLength(40);
    expect(queries[0]).toMatchObject({ channel: "project_many", state: "all" });
    expect(queries.map((q) => q.after)).toEqual([undefined, "25", "50", "60"]);
  });

  it("finds labeled roots with a label filter, across pages, whoever wrote them", async () => {
    const queries: any[] = [];
    const handle = {
      threads: async (q: any) => {
        queries.push(q);
        return q.before
          ? {
              threads: [{ message: msg("3", { labels: { kind: "about" }, by: { actor: "local:user:someone" } }), last: null }],
              older: null,
            }
          : {
              threads: [
                {
                  message: msg("8", { labels: { kind: "about", status: "completed" }, by: { actor: "local:user:roman+seed" } }),
                  last: { createdAt: "2026-12-09T00:00:00.000Z" },
                },
              ],
              older: "old",
            };
      },
    };
    const found = await createBoardPort(handle as any).listThreadsLabeled("project_many", "kind", "about");
    expect(queries[0]).toMatchObject({ channel: "project_many", label: { kind: "about" } });
    expect(found.map((t) => [t.id, t.lastAt])).toEqual([
      ["8", "2026-12-09T00:00:00.000Z"],
      ["3", "2026-12-03T00:00:00.000Z"],
    ]);
  });

  it("latestMessageAt reads the channel's newest message", async () => {
    const handle = {
      channel: (name: string) => ({
        messages: async () => ({ messages: name === "empty" ? [] : [msg("9")], cursor: "9" }),
      }),
    };
    const port = createBoardPort(handle as any);
    expect(await port.latestMessageAt("project_a")).toBe("2026-12-09T00:00:00.000Z");
    expect(await port.latestMessageAt("empty")).toBeNull();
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
