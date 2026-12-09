import { useId } from "react";
import type { Project } from "../api/types";
import { ProjectCard } from "./ProjectCard";

type Props = {
  title: string;
  projects: Project[];
  emptyText: string;
  onToggleStatus: (project: Project) => Promise<void>;
};

export function ProjectSection({ title, projects, emptyText, onToggleStatus }: Props) {
  const headingId = useId();
  return (
    <section className="section" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {title} <span className="badge">{projects.length}</span>
      </h2>
      {projects.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
        <ul className="cards">
          {projects.map((p) => (
            <ProjectCard key={p.channel} project={p} onToggleStatus={onToggleStatus} />
          ))}
        </ul>
      )}
    </section>
  );
}
