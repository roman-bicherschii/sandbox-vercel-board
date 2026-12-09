import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectsPage } from "../src/components/ProjectsPage";
import { jsonResponse, project } from "./fixtures";

const alpha = project({ name: "alpha" });
const beta = project({ name: "beta", status: "completed" });

function mockApi(onPost: (url: string) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) =>
      (init?.method ?? "GET") === "GET"
        ? jsonResponse({ projects: [alpha, beta] })
        : onPost(String(input)),
    ),
  );
}

const announcer = () => screen.getByTestId("announcer");

describe("after a card moves", () => {
  it("focuses the moved card's button and announces 'alpha moved to Completed'", async () => {
    mockApi(() => jsonResponse({ changed: true, project: { ...alpha, status: "completed" } }));
    render(<ProjectsPage />);
    const active = await screen.findByRole("region", { name: /active/i });
    const completed = screen.getByRole("region", { name: /completed/i });
    expect(announcer()).toHaveAttribute("aria-live", "polite");
    expect(announcer()).toBeEmptyDOMElement();

    await userEvent.click(within(active).getByRole("button", { name: "Mark complete" }));

    const moved = await within(completed).findByRole("listitem", { name: "alpha" });
    const resume = within(moved).getByRole("button", { name: "Resume" });
    await vi.waitFor(() => expect(resume).toHaveFocus());
    expect(announcer()).toHaveTextContent("alpha moved to Completed");
  });

  it("focuses the button and announces 'beta moved to Active' after Resume", async () => {
    mockApi(() => jsonResponse({ changed: true, project: { ...beta, status: "active" } }));
    render(<ProjectsPage />);
    const active = await screen.findByRole("region", { name: /active/i });
    const completed = screen.getByRole("region", { name: /completed/i });

    await userEvent.click(within(completed).getByRole("button", { name: "Resume" }));

    const moved = await within(active).findByRole("listitem", { name: "beta" });
    await vi.waitFor(() =>
      expect(within(moved).getByRole("button", { name: "Mark complete" })).toHaveFocus(),
    );
    expect(announcer()).toHaveTextContent("beta moved to Active");
  });

  it("does not steal focus later: tabbing elsewhere after the move sticks", async () => {
    mockApi(() => jsonResponse({ changed: true, project: { ...alpha, status: "completed" } }));
    render(<ProjectsPage />);
    const active = await screen.findByRole("region", { name: /active/i });
    await userEvent.click(within(active).getByRole("button", { name: "Mark complete" }));
    const moved = await screen.findByRole("listitem", { name: "alpha" });
    await vi.waitFor(() => expect(within(moved).getByRole("button", { name: "Resume" })).toHaveFocus());

    const other = within(screen.getByRole("listitem", { name: "beta" })).getByRole("button");
    other.focus();
    await new Promise((r) => setTimeout(r, 20));
    expect(other).toHaveFocus();
  });
});

describe("when the request fails", () => {
  it("shows 'Could not reach the API (502). Try again.' for a non-JSON 5xx and does not move, focus or announce", async () => {
    mockApi(() => new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }));
    render(<ProjectsPage />);
    const active = await screen.findByRole("region", { name: /active/i });
    const card = within(active).getByRole("listitem", { name: "alpha" });

    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));

    expect(await within(card).findByRole("alert")).toHaveTextContent(
      "Could not reach the API (502). Try again.",
    );
    expect(within(active).getByRole("listitem", { name: "alpha" })).toBe(card);
    expect(announcer()).toBeEmptyDOMElement();
  });
});
