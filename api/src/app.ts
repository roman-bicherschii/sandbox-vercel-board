import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { BoardUnavailableError, createBoardPort, type BoardPort } from "./board-port.js";
import { listProjects } from "./projects.js";

export interface AppDeps {
  /** Board access; created lazily from the environment when omitted. */
  board?: BoardPort;
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function createApp(deps: AppDeps = {}) {
  let port = deps.board;
  const boardPort = () => (port ??= createBoardPort());

  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/projects", async (c) => {
    const projects = await listProjects(boardPort());
    return c.json({ projects });
  });

  app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

  app.onError((err, c) => {
    if (err instanceof BoardUnavailableError) {
      console.error("board unavailable:", err.cause);
      return c.json(errorBody("board_unavailable", "Could not read the board. Try again."), 502);
    }
    console.error(err);
    return c.json(errorBody("internal", "Unexpected error."), 500 as ContentfulStatusCode);
  });

  return app;
}
