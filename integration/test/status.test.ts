// POST /api/projects/:name/complete|resume end to end on a seeded in-memory board.
// IDs (W1, K1, …) are the scenarios in docs/test-plan.md.
import { describe, expect, it } from "vitest";
import { aboutRoots, channelPaths, replies, seededApp } from "./helpers.js";

describe("complete / resume", () => {
  it("W1–W4: complete, repeat, resume, repeat on a project with no about thread", async () => {
    const { team, post, project } = await seededApp();
    expect(await aboutRoots(team, "project_a_b")).toHaveLength(0);

    const c1 = await post("a_b", "complete");
    expect(c1.res.status).toBe(200);
    expect(c1.body.changed).toBe(true);
    expect(c1.body.project.status).toBe("completed");
    expect(c1.body.project.statusChangedAt).not.toBeNull();
    expect(await project("a_b")).toEqual(c1.body.project); // W9

    const c2 = await post("a_b", "complete");
    expect(c2.body).toMatchObject({ changed: false, project: { status: "completed" } });

    const r1 = await post("a_b", "resume");
    expect(r1.body).toMatchObject({ changed: true, project: { status: "active" } });
    expect(await project("a_b")).toEqual(r1.body.project);

    const r2 = await post("a_b", "resume");
    expect(r2.body.changed).toBe(false);

    const roots = await aboutRoots(team, "project_a_b");
    expect(roots).toHaveLength(1);
    expect(roots[0]!.message.labels).toMatchObject({ kind: "about", status: "active" });
    expect(await replies(team, roots[0]!.message.id)).toEqual(["Marked completed.", "Marked active."]);
  });

  it("W5: resuming a never-marked project writes nothing", async () => {
    const { team, post } = await seededApp();
    const r = await post("notasks", "resume");
    expect(r.res.status).toBe(200);
    expect(r.body).toMatchObject({ changed: false, project: { status: "active", statusChangedAt: null } });
    expect(await aboutRoots(team, "project_notasks")).toHaveLength(0);
  });

  it("W6: completing labels the existing about thread that has no status", async () => {
    const { team, post } = await seededApp();
    const before = await aboutRoots(team, "project_about_nostatus");
    const r = await post("about_nostatus", "complete");
    expect(r.body).toMatchObject({ changed: true, project: { status: "completed" } });
    const after = await aboutRoots(team, "project_about_nostatus");
    expect(after.map((t) => t.message.id)).toEqual(before.map((t) => t.message.id));
    expect(after[0]!.message.labels.status).toBe("completed");
  });

  it("W7: with two about threads only the oldest is written", async () => {
    const { team, post } = await seededApp();
    const [oldest, newer] = await aboutRoots(team, "project_two_abouts");
    const r = await post("two_abouts", "resume");
    expect(r.body).toMatchObject({ changed: true, project: { status: "active" } });
    const [o2, n2] = await aboutRoots(team, "project_two_abouts");
    expect(o2!.message.id).toBe(oldest!.message.id);
    expect(o2!.message.labels.status).toBe("active");
    expect(n2!.message.labels).toEqual(newer!.message.labels);
    expect(await replies(team, newer!.message.id)).toEqual([]);
  });

  it("W8: an about thread past the first page is found (no second about thread)", async () => {
    const { team, post } = await seededApp();
    const r = await post("many", "complete");
    expect(r.body).toMatchObject({ changed: false, project: { status: "completed" } });
    expect(await aboutRoots(team, "project_many")).toHaveLength(1);
  });

  it("W8b: an empty channel can be completed and resumed", async () => {
    const { post, project } = await seededApp();
    expect((await post("empty", "complete")).body).toMatchObject({ changed: true, project: { status: "completed" } });
    expect((await project("empty"))?.updatedAt).not.toBeNull();
    expect((await post("empty", "resume")).body).toMatchObject({ changed: true, project: { status: "active" } });
  });

  it("W20: complete/resume never changes task counts", async () => {
    const { post, project } = await seededApp();
    const before = (await project("alpha"))!.taskCounts;
    await post("alpha", "complete");
    await post("alpha", "resume");
    expect((await project("alpha"))!.taskCounts).toEqual(before);
  });

  it("W17: the request body is ignored", async () => {
    const { post } = await seededApp();
    const json = { headers: { "content-type": "application/json" } };
    const a = await post("9", "complete", { ...json, body: JSON.stringify({ status: "active" }) });
    expect(a.body).toMatchObject({ changed: true, project: { status: "completed" } });
    const b = await post("9", "resume", { ...json, body: "{nope" });
    expect(b.body).toMatchObject({ changed: true, project: { status: "active" } });
    const c = await post("9", "complete", { headers: { "content-type": "text/plain" }, body: "hello" });
    expect(c.res.status).toBe(200);
  });

  it("responses carry application/json; charset=utf-8", async () => {
    const { post } = await seededApp();
    expect((await post("a_b", "complete")).res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect((await post("gamma", "complete")).res.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });
});

describe("unknown and invalid names", () => {
  // W10–W16: 404 project_not_found, and nothing is written anywhere on the board.
  const notFound = [
    "gamma",
    "", // W11 //complete
    "%20",
    "caf%C3%A9", // W12 (C1)
    "Alpha",
    "a.b",
    "a%20b",
    "a%00b",
    "project_alpha", // W13
    "%E0%A4%A", // W14
    "%",
    "nested%2Fchild", // W15 (C2)
    "team", // W16
    "..%2Fteam",
    "%2E%2E%2Fteam",
  ];

  it.each(notFound)("W10–W16: %j → 404 project_not_found, no write", async (name) => {
    const { team, post } = await seededApp();
    const channelsBefore = await channelPaths(team);
    for (const action of ["complete", "resume"] as const) {
      const r = await post(name, action);
      expect(r.res.status).toBe(404);
      expect(r.body.error.code).toBe("project_not_found");
      expect(r.body.error.message).not.toMatch(/token|BOARD_|eyJ/i);
    }
    expect(await channelPaths(team)).toEqual(channelsBefore);
    expect(await aboutRoots(team, "project_nested/child")).toHaveLength(0);
  });

  it("W12: dot segments are normalized by the router → 404 not_found", async () => {
    const { post } = await seededApp();
    for (const name of ["..", "%2e%2e"]) {
      const r = await post(name, "complete");
      expect(r.res.status).toBe(404);
      expect(r.body.error.code).toMatch(/^(not_found|project_not_found)$/);
    }
  });

  it("W18: other methods and unknown actions are JSON 404 not_found", async () => {
    const { app } = await seededApp();
    for (const [method, path] of [
      ["GET", "/api/projects/9/complete"],
      ["PUT", "/api/projects/9/complete"],
      ["DELETE", "/api/projects/9/resume"],
      ["PATCH", "/api/projects/9/resume"],
      ["POST", "/api/projects/9/explode"],
      ["POST", "/api/projects"],
    ] as const) {
      const r = await app.request(path, { method });
      expect(r.status, `${method} ${path}`).toBe(404);
      expect(await r.json()).toMatchObject({ error: { code: "not_found" } });
    }
  });
});

describe("concurrency", () => {
  it("K1: 10 parallel completes on a project with no about thread → one change, one about thread", async () => {
    const { team, post, project } = await seededApp();
    const results = await Promise.all(Array.from({ length: 10 }, () => post("notasks", "complete")));
    expect(results.map((r) => r.res.status)).toEqual(Array(10).fill(200));
    expect(results.filter((r) => r.body.changed)).toHaveLength(1);
    const roots = await aboutRoots(team, "project_notasks");
    expect(roots).toHaveLength(1);
    expect(await replies(team, roots[0]!.message.id)).toEqual(["Marked completed."]);
    expect((await project("notasks"))?.status).toBe("completed");
  });

  it("K2: 10 parallel completes on a project with an about thread → one change", async () => {
    const { post } = await seededApp();
    const results = await Promise.all(Array.from({ length: 10 }, () => post("resumed", "complete")));
    expect(results.every((r) => r.res.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.changed)).toHaveLength(1);
  });

  it("K3: mixed parallel complete/resume stays consistent with the label and the log", async () => {
    const { team, post, project } = await seededApp();
    const [root] = await aboutRoots(team, "project_resumed");
    const logBefore = await replies(team, root!.message.id);
    let changes = 0;
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) => post("resumed", i % 2 ? "resume" : "complete")),
      );
      for (const r of results) expect([200, 409]).toContain(r.res.status);
      changes += results.filter((r) => r.res.status === 200 && r.body.changed).length;
    }
    const [after] = await aboutRoots(team, "project_resumed");
    const log = await replies(team, after!.message.id);
    expect(log).toHaveLength(logBefore.length + changes);
    // The log alternates, and its last line matches the label and the list.
    const added = log.slice(logBefore.length);
    for (let i = 1; i < added.length; i++) expect(added[i]).not.toBe(added[i - 1]);
    const status = after!.message.labels.status ?? "active";
    if (added.length) expect(added.at(-1)).toBe(`Marked ${status}.`);
    expect((await project("resumed"))?.status).toBe(status);
  });

  it("K4: a status changed by someone else between requests is picked up", async () => {
    const { team, post } = await seededApp();
    await post("a_b", "complete");
    const [root] = await aboutRoots(team, "project_a_b");
    await team.as("person").label(root!.message.id, { set: { status: "active" } });
    const r = await post("a_b", "complete");
    expect(r.body).toMatchObject({ changed: true, project: { status: "completed" } });
  });
});
