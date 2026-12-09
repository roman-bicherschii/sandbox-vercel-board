// Shapes from docs/api-contract.md (board task #23). Keep in step with the contract.

export type ProjectStatus = "active" | "completed";

export type TaskCounts = {
  open: number;
  waiting: number;
  ready: number;
  claimed: number;
  blocked: number;
  completed: number;
  failed: number;
  canceled: number;
  total: number;
};

export type Project = {
  name: string;
  channel: string;
  status: ProjectStatus;
  statusChangedAt: string | null;
  taskCounts: TaskCounts;
  updatedAt: string | null;
};

export type ProjectsResponse = { projects: Project[] };

export type ApiErrorBody = { error: { code: string; message: string } };

export type StatusAction = "complete" | "resume";

export type StatusChangeResponse = { changed: boolean; project: Project };
