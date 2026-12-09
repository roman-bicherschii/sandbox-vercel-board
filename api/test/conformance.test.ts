import { describe, expect, it } from "vitest";
import { createApp, JSON_TYPE } from "../src/app.js";
import { BoardUnavailableError } from "../src/board-port.js";
import { FakeBoard } from "./fake-board.js";

function app(board = new FakeBoard({ project_alpha: [] })) {
  return createApp({ board });
}

describe("unknown routes and methods answer JSON 404 not_found", () => {
  it.each([
    ["GET", "/"],
    ["GET", "/api"],
    ["GET", "/api/project"],
    ["GET", "/api/projects/alpha"],
    ["POST", "/api/projects"],
    ["DELETE", "/api/projects"],
    ["GET", "/api/projects/alpha/complete"],
    ["PUT", "/api/projects/alpha/complete"],
    ["DELETE", "/api/projects/alpha/complete"],
    ["PATCH", "/api/projects/alpha/resume"],
    ["GET", "/api/projects/alpha/resume"],
    ["POST", "/api/health"],
  ])("%s %s", async (method, path) => {
    const res = await app().request(path, { method });
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toBe(JSON_TYPE);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
  });
});

describe("every JSON response is application/json; charset=utf-8", () => {
  it.each([
    ["GET /api/health", "GET", "/api/health", 200],
    ["GET /api/projects", "GET", "/api/projects", 200],
    ["POST complete", "POST", "/api/projects/alpha/complete", 200],
    ["POST resume", "POST", "/api/projects/alpha/resume", 200],
    ["unknown project", "POST", "/api/projects/gamma/complete", 404],
    ["invalid name", "POST", "/api/projects/Alpha/complete", 404],
    ["empty name", "POST", "/api/projects//complete", 404],
    ["unknown route", "GET", "/api/nope", 404],
  ])("%s", async (_, method, path, status) => {
    const res = await app().request(path, { method });
    expect(res.status).toBe(status);
    expect(res.headers.get("Content-Type")).toBe(JSON_TYPE);
  });

  it("on 409 status_conflict", async () => {
    const board = new FakeBoard({ project_alpha: [] });
    board.setLabelIf = async () => {
      const { LabelConflictError } = await import("../src/board-port.js");
      throw new LabelConflictError();
    };
    const res = await app(board).request("/api/projects/alpha/complete", { method: "POST" });
    expect(res.status).toBe(409);
    expect(res.headers.get("Content-Type")).toBe(JSON_TYPE);
  });

  it("on 502 board_unavailable", async () => {
    const board = new FakeBoard();
    board.listChannels = async () => {
      throw new BoardUnavailableError(new Error("down"));
    };
    const res = await app(board).request("/api/projects");
    expect(res.status).toBe(502);
    expect(res.headers.get("Content-Type")).toBe(JSON_TYPE);
  });

  it("on 500 internal", async () => {
    const board = new FakeBoard();
    board.listChannels = async () => {
      throw new Error("boom");
    };
    const res = await app(board).request("/api/projects");
    expect(res.status).toBe(500);
    expect(res.headers.get("Content-Type")).toBe(JSON_TYPE);
  });
});
