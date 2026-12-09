import { useEffect, useRef, useState } from "react";
import type { Project } from "../api/types";
import { formatTimestamp, NO_DATE } from "../format";

type Props = {
  project: Project;
  /** Changes the project's status; rejects with an Error whose message is safe to show. */
  onToggleStatus: (project: Project) => Promise<void>;
  /** Move keyboard focus to the action button (after the card moved sections). */
  focusAction?: boolean;
  onFocused?: () => void;
};

export function ProjectCard({ project, onToggleStatus, focusAction = false, onFocused }: Props) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Browsers drop focus from a button while it's disabled. After a failed action,
  // give focus back to the action button, unless the user has moved it elsewhere.
  const restoreFocusAfterError = useRef(false);
  const { taskCounts: c } = project;
  const isActive = project.status === "active";

  useEffect(() => {
    if (!focusAction) return;
    buttonRef.current?.focus();
    onFocused?.();
  }, [focusAction, onFocused]);

  useEffect(() => {
    if (pending || !restoreFocusAfterError.current) return;
    restoreFocusAfterError.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) buttonRef.current?.focus();
  }, [pending]);

  async function handleClick() {
    setPending(true);
    setError(null);
    try {
      await onToggleStatus(project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      restoreFocusAfterError.current = true;
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="card" aria-label={project.name}>
      <h3 className="card-title" title={project.name}>
        {project.name}
      </h3>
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
        Last update <Timestamp iso={project.updatedAt} />
      </p>
      <p className="updated">
        Status changed <Timestamp iso={project.statusChangedAt} />
      </p>
      <div className="card-actions">
        <button
          ref={buttonRef}
          type="button"
          onClick={handleClick}
          disabled={pending}
          aria-busy={pending}
        >
          {isActive ? "Mark complete" : "Resume"}
        </button>
        {error && (
          <div role="alert" className="inline-error">
            <span>{error}</span>{" "}
            <button type="button" className="link-button" onClick={handleClick} disabled={pending}>
              Retry
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function Timestamp({ iso }: { iso: string | null }) {
  const text = formatTimestamp(iso);
  if (!iso || text === NO_DATE) return <span>{text}</span>;
  return <time dateTime={iso}>{text}</time>;
}
