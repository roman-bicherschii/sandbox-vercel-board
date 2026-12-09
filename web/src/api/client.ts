import type {
  ApiErrorBody,
  ProjectsResponse,
  StatusAction,
  StatusChangeResponse,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== "object" || value === null) return false;
  const error = (value as { error?: unknown }).error;
  return (
    typeof error === "object" &&
    error !== null &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

async function toApiError(res: Response): Promise<ApiError> {
  const body: unknown = await res.json().catch(() => null);
  if (isApiErrorBody(body)) {
    return new ApiError(res.status, body.error.code, body.error.message);
  }
  // No contract error body: the API or the dev proxy in front of it is down or broken.
  const message =
    res.status >= 500
      ? `Could not reach the API (${res.status}). Try again.`
      : `Request failed (${res.status}).`;
  return new ApiError(res.status, "unknown", message);
}

export async function fetchProjects(signal?: AbortSignal): Promise<ProjectsResponse> {
  const res = await fetch("/api/projects", {
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as ProjectsResponse;
}

/** POST /api/projects/:name/complete|resume. Idempotent; resolves with the project's new state. */
export async function setProjectStatus(
  name: string,
  action: StatusAction,
): Promise<StatusChangeResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(name)}/${action}`, {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as StatusChangeResponse;
}
