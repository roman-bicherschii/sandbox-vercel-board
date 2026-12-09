import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { BoardUnavailableError, createBoardPort, type BoardPort } from "./board-port.js";
import {
  listProjects,
  ProjectNotFoundError,
  setProjectStatus,
  StatusConflictError,
  type ProjectStatus,
} from "./projects.js";

const ACTIONS: Record<string, ProjectStatus> = { complete: "completed", resume: "active" };

export interface AppDeps {
  /** Board access; created lazily from the environment when omitted. */
  board?: BoardPort;
}

export const JSON_TYPE = "application/json; charset=utf-8";

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function createApp(deps: AppDeps = {}) {
  let port = deps.board;
  const boardPort = () => (port ??= createBoardPort());

  const app = new Hono();

  // The contract promises `application/json; charset=utf-8` on every JSON response, errors included.
  app.use("*", async (c, next) => {
    await next();
    const type = c.res.headers.get("Content-Type");
    if (type && /^application\/json\s*(;|$)/i.test(type) && !/charset=/i.test(type)) {
      c.res.headers.set("Content-Type", JSON_TYPE);
    }
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/projects", async (c) => {
    const projects = await listProjects(boardPort());
    return c.json({ projects });
  });

  app.post("/api/projects/:name/:action{complete|resume}", async (c) => {
    const target = ACTIONS[c.req.param("action")]!;
    const result = await setProjectStatus(boardPort(), c.req.param("name"), target);
    return c.json(result);
  });

  // An empty name (`/api/projects//complete`) is an unknown project, not an unknown route.
  app.post("/api/projects//:action{complete|resume}", (c) =>
    c.json(errorBody("project_not_found", 'No project named "".'), 404),
  );

  app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

  app.onError((err, c) => {
    if (err instanceof ProjectNotFoundError) {
      return c.json(errorBody("project_not_found", err.message), 404);
    }
    if (err instanceof StatusConflictError) {
      return c.json(errorBody("status_conflict", err.message), 409);
    }
    if (err instanceof BoardUnavailableError) {
      console.error("board unavailable:", err.cause);
      return c.json(errorBody("board_unavailable", "Could not read the board. Try again."), 502);
    }
    console.error(err);
    return c.json(errorBody("internal", "Unexpected error."), 500 as ContentfulStatusCode);
  });

  return app;
}
