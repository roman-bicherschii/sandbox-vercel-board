# Board dashboard API contract (v1)

Board task #23. Implementation: #25 (list), #27 (complete/resume).

Base path: `/api`. All bodies are JSON (`Content-Type: application/json; charset=utf-8`).
The API talks to the board server-side; board credentials (`BOARD_URL`, `BOARD_TOKEN`,
`vercel login`) never leave the server and no response ever contains a token.

## Domain conventions

### What is a project

- A project is any board channel whose full name starts with `project_`.
- Its **name** is the rest of the channel name: `project_alpha` → `alpha`,
  `project_a_b` → `a_b`, `project_x/y` → `x/y`. Kept exactly as on the board.
- The board itself only allows channel paths of lowercase letters, digits, `_`, `-` and `/`
  (it refuses `project_café`, `project_A`, `project_a.b` with `invalid channel path`), so names
  are limited to those characters. The API doesn't rely on that: any name is matched exactly.
- The channel `project_` (empty name) is **not** a project: it has no name to address. It is
  left out of the list, and complete/resume on it is 404 `project_not_found` (confirmed by lead).
- Channels that don't start with `project_` (`team`, `projects`, `Project_x`) are ignored.
- In URLs, `:name` is the name percent-encoded with `encodeURIComponent`
  (`x/y` → `x%2Fy`; a name the board can't hold, such as `caf%C3%A9`, is a 404).

### Status marker (stored on the board)

- Each project may have one **about thread**: a root message in the project channel with the
  label `kind=about`. Its text is informational (`About this project. Status is kept in this
  thread's labels.`).
- Status lives in the about thread root's label `status`, value `active` or `completed`.
- No about thread, or no `status` label on it → the project is `active` (the default).
- The about thread is created on the first complete/resume that needs it, posted with the
  idempotency id `project-about:<channel>` (e.g. `project-about:project_alpha`), so two concurrent first writes from the API create one thread.
  If several `kind=about` roots exist anyway, the **oldest** one (lowest message id) is the marker.
- Writes are conditional: the API sets `status` with `if: { status: <value it read> }` (or
  `if: { status: null }` when unset). On a conflict it re-reads and decides again (see below).
- Every status change also posts a reply in the about thread (`Marked completed.` /
  `Marked active.`), so the thread is the project's status log. `statusChangedAt` is the time of
  the about thread's newest message.
- The about thread is not a task and is not counted in `taskCounts`.

### Task counts

Every thread in the project channel that is a board task is counted once by its `board.task`
state (`waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`, `canceled`):

| Field | Meaning |
| --- | --- |
| `waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`, `canceled` | tasks in that state |
| `open` | `waiting + ready + claimed + blocked` (not finished) |
| `total` | every task, all states, canceled included |

Note: `blocked` is also part of `open`.

## Shapes

```ts
type ProjectStatus = "active" | "completed";

type Project = {
  name: string;               // channel name without the "project_" prefix
  channel: string;            // full board channel, e.g. "project_alpha"
  status: ProjectStatus;
  statusChangedAt: string | null; // ISO 8601: newest message in the about thread; null = no about thread
  taskCounts: {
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
  updatedAt: string | null;   // ISO 8601: latest message in the channel (any thread); null = empty channel
};

type ApiError = {
  error: {
    code: string;    // stable, machine-readable (see each endpoint)
    message: string; // human-readable, safe to show; never contains credentials
  };
};
```

## `GET /api/projects`

Lists every project, sorted by `name` (code-point order, ascending). No query parameters, no
paging in v1.

**200**

```json
{
  "projects": [
    {
      "name": "alpha",
      "channel": "project_alpha",
      "status": "active",
      "statusChangedAt": null,
      "taskCounts": {
        "open": 3, "waiting": 1, "ready": 1, "claimed": 0, "blocked": 1,
        "completed": 2, "failed": 1, "canceled": 0, "total": 6
      },
      "updatedAt": "2026-12-09T14:02:11.000Z"
    },
    {
      "name": "beta",
      "channel": "project_beta",
      "status": "completed",
      "statusChangedAt": "2026-12-08T17:40:00.000Z",
      "taskCounts": {
        "open": 0, "waiting": 0, "ready": 0, "claimed": 0, "blocked": 0,
        "completed": 0, "failed": 0, "canceled": 0, "total": 0
      },
      "updatedAt": "2026-12-08T17:40:00.000Z"
    }
  ]
}
```

No projects → `200 {"projects": []}`.

**502** — the board couldn't be reached or refused the API's credentials:

```json
{ "error": { "code": "board_unavailable", "message": "Could not read the board. Try again." } }
```

**500** — anything unexpected:

```json
{ "error": { "code": "internal", "message": "Unexpected error." } }
```

## `POST /api/projects/:name/complete`
## `POST /api/projects/:name/resume`

Sets the project's status to `completed` (complete) or `active` (resume). No request body
(any body is ignored). Both are idempotent.

**200** — the project now has the requested status. `changed` is `false` when it already had it
(no write was made).

```json
{
  "changed": true,
  "project": {
    "name": "alpha",
    "channel": "project_alpha",
    "status": "completed",
    "statusChangedAt": "2026-12-09T14:05:00.000Z",
    "taskCounts": {
      "open": 3, "waiting": 1, "ready": 1, "claimed": 0, "blocked": 1,
      "completed": 2, "failed": 1, "canceled": 0, "total": 6
    },
    "updatedAt": "2026-12-09T14:05:00.000Z"
  }
}
```

Repeat call (already completed):

```json
{ "changed": false, "project": { "name": "alpha", "status": "completed", "...": "same shape as above" } }
```

Resuming a project that was never marked: `200`, `changed: false`, `status: "active"` (nothing is
written; no about thread is created).

Completing a project with no about thread creates it and labels it `status=completed`:
`200`, `changed: true`.

**404** — no channel `project_<name>` exists (or `name` is empty):

```json
{ "error": { "code": "project_not_found", "message": "No project named \"gamma\"." } }
```

**409** — the status kept changing under the API (another writer won three conditional writes in
a row). Safe to retry:

```json
{ "error": { "code": "status_conflict", "message": "The project's status changed while saving. Try again." } }
```

Concurrent clicks normally don't produce a 409: if a conditional write loses because someone
else already set the same status, the API answers `200` with `changed: false`.

**502** / **500** — as for `GET /api/projects` (`board_unavailable`, `internal`).

Other methods on these paths → **404** `{ "error": { "code": "not_found", ... } }`.

## Errors summary

| Status | `code` | When |
| --- | --- | --- |
| 404 | `project_not_found` | complete/resume on an unknown project |
| 404 | `not_found` | unknown route |
| 409 | `status_conflict` | status changed concurrently 3 times in a row; retry |
| 502 | `board_unavailable` | board unreachable, rate-limited, or rejected the API's credentials |
| 500 | `internal` | anything else |

## Configuration (server only)

The API uses `board()` from `@vercel/board`, which reads `BOARD_URL` (the local board from
`vb serve`, or a deployed board) and its token from the environment or the local token file.
Writes are made as the profile `dashboard` (`BOARD_PROFILE` is not used by the API).
