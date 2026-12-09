import { useState } from "react";
import type { Project } from "../api/types";
import { formatUpdatedAt } from "../format";

type Props = {
  project: Project;
  /** Changes the project's status; rejects with an Error whose message is safe to show. */
  onToggleStatus: (project: Project) => Promise<void>;
};

export function ProjectCard({ project, onToggleStatus }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { taskCounts: c } = project;
  const isActive = project.status === "active";

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      await onToggleStatus(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="card" aria-label={project.name}>
      <h3 className="card-title">{project.name}</h3>
      <dl className="counts">
        <div>
          <dt>Open</dt>
          <dd>{c.open}</dd>
        </div>
        <div>
          <dt>Completed</dt>
          <dd>{c.completed}</dd>
        </div>
        <div>
          <dt>Failed</dt>
          <dd>{c.failed}</dd>
        </div>
        <div>
          <dt>Blocked</dt>
          <dd>{c.blocked}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{c.total}</dd>
        </div>
      </dl>
      <p className="updated">
        {project.updatedAt ? (
          <>
            Last update{" "}
            <time dateTime={project.updatedAt}>{formatUpdatedAt(project.updatedAt)}</time>
          </>
        ) : (
          formatUpdatedAt(null)
        )}
      </p>
      <div className="card-actions">
        <button type="button" onClick={handleClick} disabled={pending} aria-busy={pending}>
          {isActive ? "Mark complete" : "Resume"}
        </button>
        {error && (
          <p role="alert" className="inline-error">
            {error}
          </p>
        )}
      </div>
    </li>
  );
}
