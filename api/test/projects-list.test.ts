import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BoardUnavailableError, type BoardPort } from "../src/board-port.js";
import { projectName } from "../src/projects.js";
import { about, FakeBoard, task, thread } from "./fake-board.js";

const ZERO = { open: 0, waiting: 0, ready: 0, claimed: 0, blocked: 0, completed: 0, failed: 0, canceled: 0, total: 0 };

async function get(board: BoardPort) {
  const res = await createApp({ board }).request("/api/projects");
  return { status: res.status, body: (await res.json()) as any };
}

describe("projectName", () => {
  it.each([
    ["project_alpha", "alpha"],
    ["project_a_b", "a_b"],
    ["project_with-dash", "with-dash"],
    ["project_9", "9"],
    ["project__x", "_x"],
    ["project_café", null],
    ["project_A", null],
    ["project_a.b", null],
    ["project_nested/child", null],
    ["project_", null],
    ["projects", null],
    ["team", null],
    ["Project_x", null],
  ])("%s -> %s", (channel, name) => {
    expect(projectName(channel)).toBe(name);
  });
});

describe("GET /api/projects", () => {
  it("returns an empty list when there are no projects", async () => {
    const { status, body } = await get(new FakeBoard({ team: [thread()] }));
    expect(status).toBe(200);
    expect(body).toEqual({ projects: [] });
  });

  it("returns an empty list on an empty board", async () => {
    expect((await get(new FakeBoard())).body).toEqual({ projects: [] });
  });

  it("ignores non-project channels and the unnamed project_ channel", async () => {
    const { body } = await get(
      new FakeBoard({ team: [], projects: [], project_: [], Project_x: [], project_alpha: [] }),
    );
    expect(body.projects.map((p: any) => p.channel)).toEqual(["project_alpha"]);
  });

  it("excludes nested channels (project_x/child) and their parent path", async () => {
    const { body } = await get(new FakeBoard({ "project_nested/child": [task("ready")], project_alpha: [] }));
    expect(body.projects.map((p: any) => p.channel)).toEqual(["project_alpha"]);
  });

  it("finds an about thread posted by anyone, past many other threads", async () => {
    const many = Array.from({ length: 70 }, () => thread());
    const { body } = await get(new FakeBoard({ project_many: [...many, about("completed")] }));
    expect(body.projects[0].status).toBe("completed");
  });

  it("counts 60 tasks", async () => {
    const tasks = [
      ...Array.from({ length: 25 }, () => task("ready")),
      ...Array.from({ length: 20 }, () => task("completed")),
      ...Array.from({ length: 15 }, () => task("failed")),
    ];
    const { body } = await get(new FakeBoard({ project_many: tasks }));
    expect(body.projects[0].taskCounts).toMatchObject({ open: 25, ready: 25, completed: 20, failed: 15, total: 60 });
  });

  it("an empty project is active with zero counts and null dates", async () => {
    const { body } = await get(new FakeBoard({ project_alpha: [] }));
    expect(body.projects).toEqual([
      { name: "alpha", channel: "project_alpha", status: "active", statusChangedAt: null, taskCounts: ZERO, updatedAt: null },
    ]);
  });

  it("a project with no about thread is active", async () => {
    const { body } = await get(new FakeBoard({ project_alpha: [task("ready"), thread()] }));
    expect(body.projects[0].status).toBe("active");
    expect(body.projects[0].statusChangedAt).toBeNull();
  });

  it("an about thread without a status label is active", async () => {
    const { body } = await get(new FakeBoard({ project_alpha: [about(null)] }));
    expect(body.projects[0].status).toBe("active");
  });

  it("a project marked completed is completed", async () => {
    const { body } = await get(
      new FakeBoard({
        project_beta: [about("completed", { createdAt: "2026-12-08T10:00:00.000Z", lastAt: "2026-12-08T17:40:00.000Z" })],
      }),
    );
    expect(body.projects[0]).toMatchObject({
      name: "beta",
      status: "completed",
      statusChangedAt: "2026-12-08T17:40:00.000Z",
    });
  });

  it("a project marked active again is active", async () => {
    const { body } = await get(new FakeBoard({ project_beta: [about("active")] }));
    expect(body.projects[0].status).toBe("active");
  });

  it("uses the oldest about thread when there are several", async () => {
    const older = about("completed");
    const newer = about("active");
    const { body } = await get(new FakeBoard({ project_beta: [newer, older] }));
    expect(body.projects[0].status).toBe("completed");
  });

  it("counts tasks by state, skipping plain threads and the about thread", async () => {
    const { body } = await get(
      new FakeBoard({
        project_alpha: [
          task("waiting"),
          task("ready"),
          task("ready"),
          task("claimed"),
          task("blocked"),
          task("completed"),
          task("completed"),
          task("failed"),
          task("canceled"),
          thread(),
          about("completed"),
        ],
      }),
    );
    expect(body.projects[0].taskCounts).toEqual({
      open: 5,
      waiting: 1,
      ready: 2,
      claimed: 1,
      blocked: 1,
      completed: 2,
      failed: 1,
      canceled: 1,
      total: 9,
    });
  });

  it("updatedAt is the newest message across threads", async () => {
    const { body } = await get(
      new FakeBoard({
        project_alpha: [
          thread({ createdAt: "2026-12-01T00:00:00.000Z", lastAt: "2026-12-05T12:00:00.000Z" }),
          task("ready", { createdAt: "2026-12-03T00:00:00.000Z" }),
        ],
      }),
    );
    expect(body.projects[0].updatedAt).toBe("2026-12-05T12:00:00.000Z");
  });

  it("sorts projects by name", async () => {
    const { body } = await get(new FakeBoard({ project_zeta: [], project_alpha: [], project_a_b: [], "project_a-b": [] }));
    expect(body.projects.map((p: any) => p.name)).toEqual(["a-b", "a_b", "alpha", "zeta"]);
  });

  it("answers 502 board_unavailable when the board fails", async () => {
    const failing = new FakeBoard();
    failing.listChannels = async () => {
      throw new BoardUnavailableError(new Error("ECONNREFUSED"));
    };
    const { status, body } = await get(failing);
    expect(status).toBe(502);
    expect(body).toEqual({ error: { code: "board_unavailable", message: "Could not read the board. Try again." } });
  });

  it("answers 500 internal on an unexpected error, without leaking it", async () => {
    const failing = new FakeBoard();
    failing.listChannels = async () => {
      throw new Error("secret-token-123");
    };
    const res = await createApp({ board: failing }).request("/api/projects");
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret-token-123");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Unexpected error." } });
  });

  it("answers 404 not_found for unknown routes", async () => {
    const res = await createApp({ board: new FakeBoard() }).request("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
  });
});
