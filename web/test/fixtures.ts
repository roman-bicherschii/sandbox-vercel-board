import type { Project } from "../src/api/types";

export function project(overrides: Partial<Project> = {}): Project {
  const name = overrides.name ?? "alpha";
  return {
    name,
    channel: `project_${name}`,
    status: "active",
    statusChangedAt: null,
    taskCounts: {
      open: 3, waiting: 1, ready: 1, claimed: 0, blocked: 1,
      completed: 2, failed: 1, canceled: 0, total: 6,
    },
    updatedAt: "2026-12-09T14:02:11.000Z",
    ...overrides,
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
