import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "../src/api/types";
import { ProjectsPage } from "../src/components/ProjectsPage";
import { jsonResponse, project } from "./fixtures";

const alpha = project({ name: "alpha" });
const beta = project({ name: "beta", status: "completed", statusChangedAt: "2026-12-08T17:40:00.000Z" });

/** Routes fetch by URL: GET /api/projects returns the list, POSTs go to `onPost`. */
function mockApi(onPost: (url: string) => Promise<Response>) {
  const fn = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === "/api/projects" && (init?.method ?? "GET") === "GET") {
      return jsonResponse({ projects: [alpha, beta] });
    }
    return onPost(url);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function changed(p: Project, status: Project["status"]) {
  return jsonResponse({
    changed: true,
    project: { ...p, status, statusChangedAt: "2026-12-09T14:05:00.000Z" },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function sections() {
  const active = await screen.findByRole("region", { name: /active/i });
  const completed = screen.getByRole("region", { name: /completed/i });
  return { active, completed };
}

describe("Complete / Resume", () => {
  it("Mark complete moves an active card to Completed", async () => {
    const fetchMock = mockApi(async () => changed(alpha, "completed"));
    render(<ProjectsPage />);
    const { active, completed } = await sections();

    const card = within(active).getByRole("listitem", { name: "alpha" });
    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));

    const moved = await within(completed).findByRole("listitem", { name: "alpha" });
    expect(within(active).queryByRole("listitem", { name: "alpha" })).not.toBeInTheDocument();
    expect(within(moved).getByRole("button", { name: "Resume" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/alpha/complete",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("Resume moves a completed card back to Active", async () => {
    const fetchMock = mockApi(async () => changed(beta, "active"));
    render(<ProjectsPage />);
    const { active, completed } = await sections();

    const card = within(completed).getByRole("listitem", { name: "beta" });
    await userEvent.click(within(card).getByRole("button", { name: "Resume" }));

    const moved = await within(active).findByRole("listitem", { name: "beta" });
    expect(within(completed).queryByRole("listitem", { name: "beta" })).not.toBeInTheDocument();
    expect(within(moved).getByRole("button", { name: "Mark complete" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/beta/resume",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("disables the button while the request is in flight", async () => {
    const pending = deferred<Response>();
    const fetchMock = mockApi(() => pending.promise);
    render(<ProjectsPage />);
    const { active, completed } = await sections();

    const card = within(active).getByRole("listitem", { name: "alpha" });
    const button = within(card).getByRole("button", { name: "Mark complete" });
    await userEvent.click(button);

    expect(button).toBeDisabled();
    await userEvent.click(button); // ignored while disabled
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(within(active).getByRole("listitem", { name: "alpha" })).toBe(card);

    pending.resolve(changed(alpha, "completed"));
    expect(await within(completed).findByRole("listitem", { name: "alpha" })).toBeInTheDocument();
  });

  it("shows an inline error and leaves the card in place when the request fails", async () => {
    mockApi(async () =>
      jsonResponse(
        { error: { code: "board_unavailable", message: "Could not read the board. Try again." } },
        502,
      ),
    );
    render(<ProjectsPage />);
    const { active, completed } = await sections();

    const card = within(active).getByRole("listitem", { name: "alpha" });
    const button = within(card).getByRole("button", { name: "Mark complete" });
    await userEvent.click(button);

    expect(await within(card).findByRole("alert")).toHaveTextContent(
      "Could not read the board. Try again.",
    );
    expect(button).toBeEnabled();
    expect(within(active).getByRole("listitem", { name: "alpha" })).toBe(card);
    expect(within(completed).queryByRole("listitem", { name: "alpha" })).not.toBeInTheDocument();
  });

  it("clears the inline error when a retry succeeds", async () => {
    const responses = [
      jsonResponse({ error: { code: "status_conflict", message: "The project's status changed while saving. Try again." } }, 409),
      changed(alpha, "completed"),
    ];
    mockApi(async () => responses.shift()!);
    render(<ProjectsPage />);
    const { active, completed } = await sections();

    const card = within(active).getByRole("listitem", { name: "alpha" });
    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("Status changed while saving. Try again.");

    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));
    const moved = await within(completed).findByRole("listitem", { name: "alpha" });
    expect(within(moved).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("URL-encodes the project name", async () => {
    const odd = project({ name: "a/b café" });
    const fn = vi.fn<typeof fetch>(async (_input, init) =>
      (init?.method ?? "GET") === "GET"
        ? jsonResponse({ projects: [odd] })
        : changed(odd, "completed"),
    );
    vi.stubGlobal("fetch", fn);
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "a/b café" });
    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));
    expect(fn).toHaveBeenCalledWith(
      "/api/projects/a%2Fb%20caf%C3%A9/complete",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
