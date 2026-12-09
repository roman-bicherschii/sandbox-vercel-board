// GET /api/projects end to end: real app, real board code (in-memory local()), seed fixtures.
// IDs (L1, L4, …) are the scenarios in docs/test-plan.md.
import { beforeAll, describe, expect, it } from "vitest";
import { memoryBoard, seededApp, client, type Project } from "./helpers.js";
import { createApp } from "../../api/src/app.js";
import { createBoardPort } from "../../api/src/board-port.js";

const EXPECTED_NAMES = [
  "9",
  "a_b",
  "about_nostatus",
  "alpha",
  "done",
  "empty",
  "many",
  "notasks",
  "resumed",
  "two_abouts",
  "with-dash",
  "x".repeat(200),
];

const zero = { open: 0, waiting: 0, ready: 0, claimed: 0, blocked: 0, completed: 0, failed: 0, canceled: 0, total: 0 };

describe("GET /api/projects on an empty board", () => {
  it("L1: no channels at all → 200 []", async () => {
    const { list } = client(createApp({ board: createBoardPort(memoryBoard().as("dashboard")) }));
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(body).toEqual({ projects: [] });
  });

  it("L2: only non-project channels → 200 []", async () => {
    const team = memoryBoard();
    for (const ch of ["team", "projects", "project", "xproject_y", "project_nested/child", "project_"]) {
      await team.post(ch, "not a project");
    }
    const { list } = client(createApp({ board: createBoardPort(team.as("dashboard")) }));
    expect((await list()).body).toEqual({ projects: [] });
  });
});

describe("GET /api/projects on the seeded board", () => {
  let projects: Project[];
  let byName: Map<string, Project>;
  let res: Response;
  let ctx: Awaited<ReturnType<typeof seededApp>>;

  beforeAll(async () => {
    ctx = await seededApp();
    ({ res, body: { projects } } = await ctx.list());
    byName = new Map(projects.map((p) => [p.name, p]));
  });

  it("L3/L13: exactly the 12 projects, code-point order, decoys left out", () => {
    expect(res.status).toBe(200);
    expect(projects.map((p) => p.name)).toEqual(EXPECTED_NAMES);
    const channels = projects.map((p) => p.channel);
    for (const decoy of ["project_", "projects", "project", "xproject_y", "project_nested/child"]) {
      expect(channels).not.toContain(decoy);
    }
  });

  it("L12: name is the channel minus project_, unchanged (incl. a 200-char name)", () => {
    for (const p of projects) expect(p.channel).toBe(`project_${p.name}`);
    expect(byName.get("x".repeat(200))?.name).toHaveLength(200);
  });

  it("every project has exactly the contract's fields", () => {
    for (const p of projects) {
      expect(Object.keys(p).sort()).toEqual(
        ["channel", "name", "status", "statusChangedAt", "taskCounts", "updatedAt"].sort(),
      );
      expect(Object.keys(p.taskCounts).sort()).toEqual(Object.keys(zero).sort());
    }
  });

  it("L4: alpha has one task in every state; plain threads aren't counted", () => {
    expect(byName.get("alpha")?.taskCounts).toEqual({
      open: 4, waiting: 1, ready: 1, claimed: 1, blocked: 1, completed: 1, failed: 1, canceled: 1, total: 7,
    });
  });

  it("L5: notasks: counts 0, updatedAt set, active, no status change yet", () => {
    const p = byName.get("notasks")!;
    expect(p.taskCounts).toEqual(zero);
    expect(p.updatedAt).toMatch(/Z$/);
    expect(p.status).toBe("active");
    expect(p.statusChangedAt).toBeNull();
  });

  it("L6: empty channel: counts 0, updatedAt null, statusChangedAt null, active", () => {
    expect(byName.get("empty")).toMatchObject({ taskCounts: zero, updatedAt: null, statusChangedAt: null, status: "active" });
  });

  it("L7: done: completed, statusChangedAt set, about thread not counted as a task", () => {
    const p = byName.get("done")!;
    expect(p.status).toBe("completed");
    expect(p.statusChangedAt).not.toBeNull();
    expect(p.taskCounts.total).toBe(2);
  });

  it("L8: resumed: active, statusChangedAt = the newest log reply", async () => {
    const p = byName.get("resumed")!;
    expect(p.status).toBe("active");
    const { threads } = await ctx.team.threads({ channel: "project_resumed", label: { kind: "about" } });
    const root = threads.find((t) => t.message.re == null)!;
    expect(p.statusChangedAt).toBe(new Date(root.last!.createdAt).toISOString());
  });

  it("L9: about thread without a status label → active, statusChangedAt not null", () => {
    expect(byName.get("about_nostatus")).toMatchObject({ status: "active" });
    expect(byName.get("about_nostatus")?.statusChangedAt).not.toBeNull();
  });

  it("L10: two about threads: the oldest (completed) wins", () => {
    expect(byName.get("two_abouts")?.status).toBe("completed");
  });

  it("L11: 60 tasks and an about thread past the first page of 50 threads", () => {
    const p = byName.get("many")!;
    expect(p.status).toBe("completed");
    expect(p.taskCounts).toMatchObject({ completed: 50, ready: 10, open: 10, total: 60 });
  });

  it("other fixtures: one task each in the expected state", () => {
    expect(byName.get("a_b")?.taskCounts).toMatchObject({ ready: 1, open: 1, total: 1 });
    expect(byName.get("with-dash")?.taskCounts).toMatchObject({ completed: 1, open: 0, total: 1 });
    expect(byName.get("9")?.taskCounts).toMatchObject({ blocked: 1, open: 1, total: 1 });
    expect(byName.get("x".repeat(200))?.taskCounts).toMatchObject({ failed: 1, open: 0, total: 1 });
  });

  it("L14: timestamps are ISO 8601 UTC", () => {
    for (const p of projects) {
      for (const t of [p.updatedAt, p.statusChangedAt]) {
        if (t !== null) expect(t).toBe(new Date(t).toISOString());
      }
    }
  });

  it("L17: Content-Type is application/json; charset=utf-8", () => {
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });

  it("L19: query parameters are ignored", async () => {
    const r = await ctx.app.request("/api/projects?limit=1&status=completed");
    expect(((await r.json()) as { projects: Project[] }).projects.map((p) => p.name)).toEqual(EXPECTED_NAMES);
  });

  it("L20: unknown routes are JSON 404 not_found", async () => {
    for (const path of ["/api/project", "/api/projects/alpha", "/api/nope"]) {
      const r = await ctx.app.request(path);
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(await r.json()).toMatchObject({ error: { code: "not_found" } });
    }
  });
});

describe("GET /api/projects: updatedAt follows new messages", () => {
  it("L14: a reply in the oldest thread moves updatedAt to that reply", async () => {
    const { team, project } = await seededApp();
    const { threads } = await team.threads({ channel: "project_alpha", limit: 500 });
    const oldest = threads.map((t) => t.message).sort((a, b) => Number(a.id) - Number(b.id))[0]!;
    await new Promise((r) => setTimeout(r, 5));
    const reply = await team.as("qa").reply(oldest.id, "late reply");
    expect((await project("alpha"))?.updatedAt).toBe(new Date(reply.createdAt).toISOString());
  });
});
