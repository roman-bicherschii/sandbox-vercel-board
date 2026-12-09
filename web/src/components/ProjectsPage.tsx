import { useCallback, useEffect, useState } from "react";
import { ApiError, fetchProjects, setProjectStatus } from "../api/client";
import type { Project } from "../api/types";
import { ProjectSection } from "./ProjectSection";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; projects: Project[] };

export const STATUS_CONFLICT_MESSAGE = "Status changed while saving. Try again.";

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.code === "status_conflict" ? STATUS_CONFLICT_MESSAGE : err.message;
  }
  return "Could not reach the API. Try again.";
}

export function ProjectsPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    fetchProjects(controller.signal)
      .then((body) => setState({ kind: "loaded", projects: body.projects }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState({ kind: "error", message: errorMessage(err) });
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // After a move, the card remounts in the other section: focus its button again
  // and announce where it went.
  const [focusChannel, setFocusChannel] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const clearFocusRequest = useCallback(() => setFocusChannel(null), []);

  // On success the API returns the project's new state; replacing it moves the card
  // to the other section. On failure the error propagates to the card, which stays put.
  const toggleStatus = useCallback(async (project: Project) => {
    const action = project.status === "active" ? "complete" : "resume";
    let updated: Project;
    try {
      ({ project: updated } = await setProjectStatus(project.name, action));
    } catch (err) {
      throw new Error(errorMessage(err));
    }
    setState((prev) =>
      prev.kind === "loaded"
        ? {
            kind: "loaded",
            projects: prev.projects.map((p) => (p.channel === updated.channel ? updated : p)),
          }
        : prev,
    );
    if (updated.status !== project.status) {
      setFocusChannel(updated.channel);
      setAnnouncement(
        `${updated.name} moved to ${updated.status === "completed" ? "Completed" : "Active"}`,
      );
    }
  }, []);

  return (
    <main className="page">
      <h1>Projects</h1>
      <p aria-live="polite" className="visually-hidden" data-testid="announcer">
        {announcement}
      </p>
      {state.kind === "loading" && (
        <p role="status" className="muted">
          Loading projects…
        </p>
      )}
      {state.kind === "error" && (
        <div role="alert" className="error">
          <p>{state.message}</p>
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      {state.kind === "loaded" && state.projects.length === 0 && (
        <p className="muted">No projects yet</p>
      )}
      {state.kind === "loaded" && state.projects.length > 0 && (
        <>
          <ProjectSection
            title="Active"
            projects={state.projects.filter((p) => p.status === "active")}
            emptyText="No active projects."
            onToggleStatus={toggleStatus}
            focusChannel={focusChannel}
            onFocused={clearFocusRequest}
          />
          <ProjectSection
            title="Completed"
            projects={state.projects.filter((p) => p.status === "completed")}
            emptyText="No completed projects."
            onToggleStatus={toggleStatus}
            focusChannel={focusChannel}
            onFocused={clearFocusRequest}
          />
        </>
      )}
    </main>
  );
}
