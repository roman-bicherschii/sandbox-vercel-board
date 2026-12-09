import { useCallback, useEffect, useState } from "react";
import { ApiError, fetchProjects } from "../api/client";
import type { Project } from "../api/types";
import { ProjectSection } from "./ProjectSection";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; projects: Project[] };

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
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

  return (
    <main className="page">
      <h1>Projects</h1>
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
          />
          <ProjectSection
            title="Completed"
            projects={state.projects.filter((p) => p.status === "completed")}
            emptyText="No completed projects."
          />
        </>
      )}
    </main>
  );
}
