import type { Project } from "../api/types";
import { formatUpdatedAt } from "../format";

export function ProjectCard({ project }: { project: Project }) {
  const { taskCounts: c } = project;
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
    </li>
  );
}
