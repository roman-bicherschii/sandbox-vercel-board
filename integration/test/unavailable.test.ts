// The board can't be reached: the API answers 502 board_unavailable and leaks nothing.
// L15, L16, L18, W19 in docs/test-plan.md.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { board } from "@vercel/board";
import { createApp } from "../../api/src/app.js";
import { createBoardPort } from "../../api/src/board-port.js";

const FAKE_TOKEN = "eyJhbGciOiJIUzI1NiJ9.qa-fake-token.signature";

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port; // nothing listens there any more
}

function expectNoSecrets(text: string, url: string) {
  expect(text).not.toContain(FAKE_TOKEN);
  expect(text).not.toMatch(/eyJ[\w-]+\./);
  expect(text).not.toContain(url);
  expect(text).not.toMatch(/BOARD_TOKEN|stack|at .*\.ts:\d+/);
}

describe("board unreachable (dead port)", () => {
  let url: string;
  let app: ReturnType<typeof createApp>;
  const saved = { ...process.env };

  beforeAll(async () => {
    url = `http://127.0.0.1:${await freePort()}/api/board`;
    process.env.BOARD_URL = url;
    process.env.BOARD_TOKEN = FAKE_TOKEN;
    delete process.env.BOARD_PROFILE;
    app = createApp({ board: createBoardPort(board().as("dashboard")) });
  });
  afterAll(() => {
    process.env = saved;
  });

  it("L15/L18: GET /api/projects → 502 board_unavailable, JSON, no URL or token", async () => {
    const res = await app.request("/api/projects");
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(JSON.parse(text)).toEqual({
      error: { code: "board_unavailable", message: "Could not read the board. Try again." },
    });
    expectNoSecrets(text + JSON.stringify([...res.headers]), url);
  });

  it("W19: complete/resume → 502 board_unavailable, no secrets", async () => {
    for (const action of ["complete", "resume"]) {
      const res = await app.request(`/api/projects/alpha/${action}`, { method: "POST" });
      const text = await res.text();
      expect(res.status).toBe(502);
      expect(JSON.parse(text)).toMatchObject({ error: { code: "board_unavailable" } });
      expectNoSecrets(text, url);
    }
  });

  it("W19: an invalid name is still 404 without asking the board (C1)", async () => {
    const res = await app.request("/api/projects/caf%C3%A9/complete", { method: "POST" });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "project_not_found" } });
  });
});

describe("board rejects the credentials", () => {
  // L16: a board that answers 401 to everything.
  let server: Server;
  let url: string;
  let app: ReturnType<typeof createApp>;
  const saved = { ...process.env };

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: "unauthorized", message: "bad token" } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/board`;
    process.env.BOARD_URL = url;
    process.env.BOARD_TOKEN = FAKE_TOKEN;
    delete process.env.BOARD_PROFILE;
    app = createApp({ board: createBoardPort(board().as("dashboard")) });
  });
  afterAll(async () => {
    process.env = saved;
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("L16/L18: GET and POST → 502 board_unavailable, token not echoed", async () => {
    for (const [method, path] of [
      ["GET", "/api/projects"],
      ["POST", "/api/projects/alpha/complete"],
    ] as const) {
      const res = await app.request(path, { method });
      const text = await res.text();
      expect(res.status, `${method} ${path}`).toBe(502);
      expect(JSON.parse(text)).toMatchObject({ error: { code: "board_unavailable" } });
      expectNoSecrets(text, url);
    }
  });
});
