import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "../src/api/types";
import { ProjectCard } from "../src/components/ProjectCard";
import { ProjectsPage } from "../src/components/ProjectsPage";
import { formatTimestamp } from "../src/format";
import { jsonResponse, project } from "./fixtures";

function renderCard(p: Project) {
  render(
    <ul>
      <ProjectCard project={p} onToggleStatus={async () => {}} />
    </ul>,
  );
  return screen.getByRole("listitem", { name: p.name });
}

describe("F6: 409 status_conflict on complete/resume", () => {
  it("shows the conflict message with a Retry that re-sends, and the card stays put until it succeeds", async () => {
    const alpha = project({ name: "alpha" });
    const posts: string[] = [];
    const replies = [
      jsonResponse(
        { error: { code: "status_conflict", message: "The project's status changed while saving. Try again." } },
        409,
      ),
      jsonResponse({ changed: true, project: { ...alpha, status: "completed" } }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if ((init?.method ?? "GET") === "GET") return jsonResponse({ projects: [alpha] });
        posts.push(String(input));
        return replies.shift()!;
      }),
    );
    render(<ProjectsPage />);
    const active = await screen.findByRole("region", { name: /active/i });
    const completed = screen.getByRole("region", { name: /completed/i });
    const card = within(active).getByRole("listitem", { name: "alpha" });

    await userEvent.click(within(card).getByRole("button", { name: "Mark complete" }));
    const alert = await within(card).findByRole("alert");
    expect(alert).toHaveTextContent("Status changed while saving. Try again.");
    expect(within(active).getByRole("listitem", { name: "alpha" })).toBe(card);
    expect(within(completed).queryByRole("listitem")).not.toBeInTheDocument();

    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await within(completed).findByRole("listitem", { name: "alpha" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(posts).toEqual(["/api/projects/alpha/complete", "/api/projects/alpha/complete"]);
  });

  it("Retry on a completed card re-sends resume", async () => {
    const beta = project({ name: "beta", status: "completed" });
    const posts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if ((init?.method ?? "GET") === "GET") return jsonResponse({ projects: [beta] });
        posts.push(String(input));
        return jsonResponse({ error: { code: "status_conflict", message: "x" } }, 409);
      }),
    );
    render(<ProjectsPage />);
    const card = await screen.findByRole("listitem", { name: "beta" });
    await userEvent.click(within(card).getByRole("button", { name: "Resume" }));
    await userEvent.click(within(await within(card).findByRole("alert")).getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(posts).toHaveLength(2));
    expect(posts).toEqual(["/api/projects/beta/resume", "/api/projects/beta/resume"]);
  });
});

describe("F7: long names", () => {
  it("renders a 200-character name in full in the DOM, truncates it with CSS and shows it in a tooltip", () => {
    const name = "n".repeat(190) + "-with-dash";
    expect(name).toHaveLength(200);
    const card = renderCard(project({ name }));
    const title = within(card).getByRole("heading", { level: 3 });
    expect(title).toHaveTextContent(name);
    expect(title).toHaveAttribute("title", name);
    expect(title).toHaveClass("card-title");
  });

  it("keeps names with slashes intact", () => {
    const card = renderCard(project({ name: "nested/child" }));
    expect(within(card).getByRole("heading", { name: "nested/child" })).toHaveAttribute("title", "nested/child");
  });
});

describe("F8: null or bad dates", () => {
  it('shows "—" for null updatedAt and statusChangedAt', () => {
    const card = renderCard(project({ name: "empty", updatedAt: null, statusChangedAt: null }));
    expect(card).toHaveTextContent("Last update —");
    expect(card).toHaveTextContent("Status changed —");
    expect(card).not.toHaveTextContent(/Invalid Date|1970/);
    expect(card.querySelector("time")).toBeNull();
  });

  it("shows real dates in <time> elements", () => {
    const card = renderCard(
      project({ updatedAt: "2026-12-09T14:02:11.000Z", statusChangedAt: "2026-12-08T17:40:00.000Z" }),
    );
    const times = [...card.querySelectorAll("time")].map((t) => t.getAttribute("datetime"));
    expect(times).toEqual(["2026-12-09T14:02:11.000Z", "2026-12-08T17:40:00.000Z"]);
    expect(card).not.toHaveTextContent("—");
  });

  it.each([null, undefined, "", "not-a-date"])("formatTimestamp(%j) is —", (value) => {
    expect(formatTimestamp(value)).toBe("—");
  });
});
