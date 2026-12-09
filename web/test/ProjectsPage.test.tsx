import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectsPage } from "../src/components/ProjectsPage";
import { jsonResponse, project } from "./fixtures";

function mockFetch(...responses: Array<Response | Error>) {
  const fn = vi.fn<typeof fetch>();
  for (const r of responses) {
    if (r instanceof Error) fn.mockRejectedValueOnce(r);
    else fn.mockResolvedValueOnce(r);
  }
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("ProjectsPage", () => {
  it("shows a loading state, then Active and Completed sections", async () => {
    const fetchMock = mockFetch(
      jsonResponse({
        projects: [
          project({ name: "alpha" }),
          project({
            name: "beta",
            status: "completed",
            statusChangedAt: "2026-12-08T17:40:00.000Z",
            taskCounts: {
              open: 0, waiting: 0, ready: 0, claimed: 0, blocked: 0,
              completed: 4, failed: 0, canceled: 1, total: 5,
            },
          }),
          project({ name: "gamma", updatedAt: null }),
        ],
      }),
    );

    render(<ProjectsPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading projects");

    const active = await screen.findByRole("region", { name: /active/i });
    const completed = screen.getByRole("region", { name: /completed/i });
    expect(fetchMock).toHaveBeenCalledWith("/api/projects", expect.anything());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    const activeCards = within(active).getAllByRole("listitem");
    expect(activeCards.map((c) => c.getAttribute("aria-label"))).toEqual(["alpha", "gamma"]);
    const completedCards = within(completed).getAllByRole("listitem");
    expect(completedCards.map((c) => c.getAttribute("aria-label"))).toEqual(["beta"]);

    const alpha = within(active).getByRole("listitem", { name: "alpha" });
    expect(within(alpha).getByText("Open").nextSibling).toHaveTextContent("3");
    expect(within(alpha).getByText("Completed").nextSibling).toHaveTextContent("2");
    expect(within(alpha).getByText("Failed").nextSibling).toHaveTextContent("1");
    expect(within(alpha).getByText("Total").nextSibling).toHaveTextContent("6");
    expect(alpha.querySelector("time")).toHaveAttribute("datetime", "2026-12-09T14:02:11.000Z");

    const beta = within(completed).getByRole("listitem", { name: "beta" });
    expect(within(beta).getByText("Completed").nextSibling).toHaveTextContent("4");
    expect(within(beta).getByText("Total").nextSibling).toHaveTextContent("5");

    const gamma = within(active).getByRole("listitem", { name: "gamma" });
    expect(within(gamma).getByText(/^Last update/)).toHaveTextContent("Last update —");
  });

  it("shows an empty message in a section with no projects", async () => {
    mockFetch(jsonResponse({ projects: [project({ name: "alpha" })] }));
    render(<ProjectsPage />);
    const completed = await screen.findByRole("region", { name: /completed/i });
    expect(within(completed).getByText("No completed projects.")).toBeInTheDocument();
  });

  it("shows 'No projects yet' when the list is empty", async () => {
    mockFetch(jsonResponse({ projects: [] }));
    render(<ProjectsPage />);
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("shows the API's error message and retries", async () => {
    const fetchMock = mockFetch(
      jsonResponse(
        { error: { code: "board_unavailable", message: "Could not read the board. Try again." } },
        502,
      ),
      jsonResponse({ projects: [project({ name: "alpha" })] }),
    );
    render(<ProjectsPage />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not read the board. Try again.");
    expect(screen.queryByRole("region")).not.toBeInTheDocument();

    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("region", { name: /active/i })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows a generic error when the request fails without an API error body", async () => {
    mockFetch(new TypeError("Failed to fetch"));
    render(<ProjectsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the API. Try again.");
  });

  it("says the API is unreachable when a 5xx has no JSON error body", async () => {
    mockFetch(new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }));
    render(<ProjectsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not reach the API (502). Try again.",
    );
  });

  it("keeps a generic message for a non-JSON 4xx", async () => {
    mockFetch(new Response("<html>nope</html>", { status: 404, headers: { "Content-Type": "text/html" } }));
    render(<ProjectsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Request failed (404).");
  });
});
