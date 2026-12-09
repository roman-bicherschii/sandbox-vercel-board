import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectsPage } from "../src/components/ProjectsPage";
import { jsonResponse, project } from "./fixtures";

const alpha = project({ name: "alpha" });
const beta = project({ name: "beta", status: "completed" });

/**
 * Real browsers drop focus from a button when it becomes disabled; jsdom doesn't.
 * The mocked POST blurs the active element while it's pending, to reproduce what
 * a browser does while the button is disabled.
 */
function mockApi(failure: () => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_input, init) => {
      if ((init?.method ?? "GET") === "GET") return jsonResponse({ projects: [alpha, beta] });
      (document.activeElement as HTMLElement | null)?.blur();
      return failure();
    }),
  );
}

const nonJson502 = () =>
  new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } });
const json409 = () =>
  jsonResponse(
    { error: { code: "status_conflict", message: "The project's status changed while saving. Try again." } },
    409,
  );

describe("focus after a failed Complete/Resume (keyboard)", () => {
  it.each([
    ["502 non-JSON", nonJson502, "Could not reach the API (502). Try again."],
    ["409 JSON", json409, "Status changed while saving. Try again."],
  ])("%s: focus returns to the card's action button and the error is announced", async (_label, failure, message) => {
    mockApi(failure);
    const user = userEvent.setup();
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "alpha" });
    const button = within(card).getByRole("button", { name: "Mark complete" });

    button.focus();
    await user.keyboard("{Enter}");

    expect(await within(card).findByRole("alert")).toHaveTextContent(message);
    await vi.waitFor(() => expect(button).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it("Resume failing on a completed card also restores focus", async () => {
    mockApi(json409);
    const user = userEvent.setup();
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "beta" });
    const button = within(card).getByRole("button", { name: "Resume" });

    button.focus();
    await user.keyboard("{Enter}");

    await within(card).findByRole("alert");
    await vi.waitFor(() => expect(button).toHaveFocus());
  });

  it("restores focus after a failed Retry from the inline error", async () => {
    mockApi(nonJson502);
    const user = userEvent.setup();
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "alpha" });
    const button = within(card).getByRole("button", { name: "Mark complete" });
    button.focus();
    await user.keyboard("{Enter}");

    const retry = within(await within(card).findByRole("alert")).getByRole("button", { name: "Retry" });
    retry.focus();
    await user.keyboard("{Enter}");

    await within(card).findByRole("alert");
    await vi.waitFor(() => expect(button).toHaveFocus());
  });

  it("does not pull focus back if the user moved focus elsewhere while it was pending", async () => {
    let release!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (_input, init) => {
        if ((init?.method ?? "GET") === "GET") return jsonResponse({ projects: [alpha, beta] });
        await new Promise<void>((r) => (release = r));
        return nonJson502();
      }),
    );
    const user = userEvent.setup();
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "alpha" });
    within(card).getByRole("button", { name: "Mark complete" }).focus();
    await user.keyboard("{Enter}");

    const other = within(screen.getByRole("listitem", { name: "beta" })).getByRole("button");
    other.focus();
    release();

    await within(card).findByRole("alert");
    await new Promise((r) => setTimeout(r, 20));
    expect(other).toHaveFocus();
  });
});
