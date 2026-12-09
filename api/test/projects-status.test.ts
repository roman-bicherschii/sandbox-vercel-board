import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BoardUnavailableError } from "../src/board-port.js";
import { about, FakeBoard, task } from "./fake-board.js";

async function post(board: FakeBoard, path: string) {
  const res = await createApp({ board }).request(path, { method: "POST" });
  return { status: res.status, body: (await res.json()) as any };
}

async function list(board: FakeBoard) {
  const res = await createApp({ board }).request("/api/projects");
  return ((await res.json()) as any).projects;
}

describe("POST /api/projects/:name/complete", () => {
  it("creates the about thread when missing and marks it completed", async () => {
    const board = new FakeBoard({ project_alpha: [task("ready")] });
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(200);
    expect(body.changed).toBe(true);
    expect(body.project).toMatchObject({ name: "alpha", channel: "project_alpha", status: "completed" });
    expect(body.project.statusChangedAt).toEqual(expect.any(String));
    expect(body.project.taskCounts.total).toBe(1);

    const created = board.channels.project_alpha!.find((t) => t.labels.kind === "about")!;
    expect(created.labels).toEqual({ kind: "about", status: "completed" });
    expect(board.writes.map((w) => w.op)).toEqual(["post", "label", "reply"]);
    expect(board.writes[0]).toMatchObject({ key: "project-about:project_alpha" });
    expect(board.writes[1]).toMatchObject({ expected: null, value: "completed" });
    expect(board.writes[2]).toMatchObject({ text: "Marked completed." });

    expect((await list(board))[0].status).toBe("completed");
  });

  it("uses an existing about thread with a conditional write", async () => {
    const marker = about("active");
    const board = new FakeBoard({ project_alpha: [marker] });
    const { body } = await post(board, "/api/projects/alpha/complete");
    expect(body.changed).toBe(true);
    expect(board.writes.map((w) => w.op)).toEqual(["label", "reply"]);
    expect(board.writes[0]).toMatchObject({ id: marker.id, expected: "active", value: "completed" });
    expect(board.channels.project_alpha).toHaveLength(1);
  });

  it("is idempotent: a repeated call is 200 with changed=false and writes nothing", async () => {
    const board = new FakeBoard({ project_alpha: [] });
    await post(board, "/api/projects/alpha/complete");
    const writes = board.writes.length;
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: false, project: { status: "completed" } });
    expect(board.writes).toHaveLength(writes);
  });
});

describe("POST /api/projects/:name/resume", () => {
  it("sets a completed project back to active", async () => {
    const board = new FakeBoard({ project_alpha: [about("completed")] });
    const { status, body } = await post(board, "/api/projects/alpha/resume");
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: true, project: { status: "active" } });
    expect(board.writes[0]).toMatchObject({ expected: "completed", value: "active" });
    expect(board.writes[1]).toMatchObject({ text: "Marked active." });
    expect((await list(board))[0].status).toBe("active");
  });

  it("on a never-marked project is changed=false and creates nothing", async () => {
    const board = new FakeBoard({ project_alpha: [task("ready")] });
    const { status, body } = await post(board, "/api/projects/alpha/resume");
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: false, project: { status: "active", statusChangedAt: null } });
    expect(board.writes).toEqual([]);
  });

  it("complete -> resume -> complete round-trips", async () => {
    const board = new FakeBoard({ project_alpha: [] });
    expect((await post(board, "/api/projects/alpha/complete")).body.project.status).toBe("completed");
    expect((await post(board, "/api/projects/alpha/resume")).body.project.status).toBe("active");
    expect((await post(board, "/api/projects/alpha/complete")).body.project.status).toBe("completed");
    expect(board.channels.project_alpha!.filter((t) => t.labels.kind === "about")).toHaveLength(1);
  });
});

describe("complete/resume errors and edge cases", () => {
  it.each(["complete", "resume"])("%s on an unknown project is 404 project_not_found", async (action) => {
    const board = new FakeBoard({ team: [], project_alpha: [] });
    const { status, body } = await post(board, `/api/projects/gamma/${action}`);
    expect(status).toBe(404);
    expect(body).toEqual({ error: { code: "project_not_found", message: 'No project named "gamma".' } });
    expect(board.writes).toEqual([]);
  });

  it("an empty name is 404 project_not_found, even when a project_ channel exists", async () => {
    const board = new FakeBoard({ project_: [] });
    const { status, body } = await post(board, "/api/projects//complete");
    expect(status).toBe(404);
    expect(body.error.code).toBe("project_not_found");
  });

  it("accepts names with digits, underscores and dashes", async () => {
    const board = new FakeBoard({ project_a_b: [], "project_with-dash": [], project_9: [] });
    expect((await post(board, "/api/projects/a_b/complete")).body.project.name).toBe("a_b");
    expect((await post(board, "/api/projects/with-dash/complete")).body.project.name).toBe("with-dash");
    expect((await post(board, "/api/projects/9/complete")).body.project.name).toBe("9");
  });

  it.each([
    ["unicode", encodeURIComponent("café")],
    ["uppercase", "Alpha"],
    ["a dot", "a.b"],
    ["a space", "a%20b"],
    ["a nested path", encodeURIComponent("nested/child")],
    ["too odd", encodeURIComponent("../team")],
  ])("a name with %s is 404 project_not_found and never reaches the board", async (_, raw) => {
    const board = new FakeBoard({ "project_nested/child": [], project_alpha: [] });
    let touched = false;
    board.listChannels = async () => {
      touched = true;
      return [];
    };
    const { status, body } = await post(board, `/api/projects/${raw}/complete`);
    expect(status).toBe(404);
    expect(body.error.code).toBe("project_not_found");
    expect(touched).toBe(false);
  });

  it("GET on an action path is 404 not_found", async () => {
    const res = await createApp({ board: new FakeBoard({ project_alpha: [] }) }).request("/api/projects/alpha/complete");
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe("not_found");
  });

  it("an unknown action is 404 not_found", async () => {
    const { status, body } = await post(new FakeBoard({ project_alpha: [] }), "/api/projects/alpha/archive");
    expect(status).toBe(404);
    expect(body.error.code).toBe("not_found");
  });

  it("losing a race to the same status answers changed=false", async () => {
    const marker = about("active");
    const board = new FakeBoard({ project_alpha: [marker] });
    board.beforeLabel = () => {
      marker.labels.status = "completed"; // another click got there first
      board.beforeLabel = null;
    };
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: false, project: { status: "completed" } });
  });

  it("losing a race to the opposite status retries and wins", async () => {
    const marker = about("active");
    const board = new FakeBoard({ project_alpha: [marker] });
    let raced = false;
    board.beforeLabel = () => {
      if (raced) return;
      raced = true;
      marker.labels.status = "bogus"; // someone wrote something else: still not completed
    };
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(200);
    expect(body).toMatchObject({ changed: true, project: { status: "completed" } });
    expect(board.writes.filter((w) => w.op === "label")).toHaveLength(2);
  });

  it("answers 409 status_conflict after losing three races", async () => {
    const marker = about("active");
    const board = new FakeBoard({ project_alpha: [marker] });
    let n = 0;
    board.beforeLabel = () => {
      marker.labels.status = `other-${n++}`;
    };
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(409);
    expect(body).toEqual({
      error: { code: "status_conflict", message: "The project's status changed while saving. Try again." },
    });
    expect(n).toBe(3);
  });

  it("two first completes create one about thread", async () => {
    const board = new FakeBoard({ project_alpha: [] });
    const app = createApp({ board });
    const [a, b] = await Promise.all([
      app.request("/api/projects/alpha/complete", { method: "POST" }),
      app.request("/api/projects/alpha/complete", { method: "POST" }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const bodies = [(await a.json()) as any, (await b.json()) as any];
    expect(bodies.map((x) => x.project.status)).toEqual(["completed", "completed"]);
    expect(bodies.filter((x) => x.changed)).toHaveLength(1);
    expect(board.channels.project_alpha!.filter((t) => t.labels.kind === "about")).toHaveLength(1);
  });

  it("still answers 200 when only the log reply fails", async () => {
    const board = new FakeBoard({ project_alpha: [] });
    board.reply = async () => {
      throw new BoardUnavailableError(new Error("down"));
    };
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(200);
    expect(body.project.status).toBe("completed");
  });

  it("answers 502 board_unavailable when the label write fails", async () => {
    const board = new FakeBoard({ project_alpha: [about(null)] });
    board.setLabelIf = async () => {
      throw new BoardUnavailableError(new Error("down"));
    };
    const { status, body } = await post(board, "/api/projects/alpha/complete");
    expect(status).toBe(502);
    expect(body.error.code).toBe("board_unavailable");
  });
});
