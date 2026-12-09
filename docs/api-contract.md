# Board dashboard API contract (v1.1)

Board task #23. Implementation: #25 (list), #27 (complete/resume), #104 (v1.1).

## Changelog

- **v1.1** (#104): project names are `[a-z0-9_-]+` only; any other name (unicode, uppercase,
  `.`, `/`, empty) is 404 `project_not_found` and never reaches the board. Nested channels
  (`project_x/child`) are not projects. The about thread is found with a `kind=about` label query
  (all pages, any author). Task counts read every page of the channel's tasks. `updatedAt` is the
  channel's newest message. **Response shapes unchanged.**
- **v1** (#23): first version.

Base path: `/api`. All bodies are JSON (`Content-Type: application/json; charset=utf-8`).
The API talks to the board server-side; board credentials (`BOARD_URL`, `BOARD_TOKEN`,
`vercel login`) never leave the server and no response ever contains a token.

## Domain conventions

### What is a project

- A project is a single-segment board channel `project_<name>` where `<name>` matches
  `[a-z0-9_-]+`: `project_alpha` → `alpha`, `project_a_b` → `a_b`, `project_with-dash` →
  `with-dash`, `project_9` → `9`. Kept exactly as on the board.
- The board only allows channel segments `[a-z0-9][a-z0-9_-]*` (it refuses `project_café`,
  `project_A`, `project_a.b` with `invalid channel path`), so no other names can exist.
- **Not projects** (left out of the list):
  - `project_` (empty name);
  - nested channels such as `project_nested/child` (v1.1: only single-segment channels);
  - channels that don't start with `project_` (`team`, `projects`, `project`, `xproject_y`).
- In URLs, `:name` is the name as is (it needs no encoding). A name that doesn't match
  `[a-z0-9_-]+` (`caf%C3%A9`, `Alpha`, `a.b`, `nested%2Fchild`, empty) is 404
  `project_not_found`, never 502: the API refuses it without asking the board.

### Status marker (stored on the board)

- Each project may have one **about thread**: a root message in the project channel with the
  label `kind=about`, posted by anyone (the API, a person, a seed script). The API finds it with
  a `kind=about` label query on the channel, reading every page, wherever it is among the
  channel's threads. Its text is informational (`About this project. Status is kept in this
  thread's labels.`).
- Status lives in the about thread root's label `status`, value `active` or `completed`.
- No about thread, or no `status` label on it → the project is `active` (the default).
- The about thread is created on the first complete/resume that needs it, posted with the
  idempotency id `project-about:<channel>` (e.g. `project-about:project_alpha`), so two concurrent
  first writes from the API create one thread. That id only dedupes the API's own posts.
  If several `kind=about` roots exist anyway, the **oldest** one (lowest message id) is the marker.
- Writes are conditional: the API sets `status` with `if: { status: <value it read> }` (or
  `if: { status: null }` when unset). On a conflict it re-reads and decides again (see below).
- Every status change also posts a reply in the about thread (`Marked completed.` /
  `Marked active.`), so the thread is the project's status log. `statusChangedAt` is the time of
  the about thread's newest message.
- The about thread is not a task and is not counted in `taskCounts`.

### Task counts

Every task in the project channel (all pages of the board's task list, all states) is counted
once by its `board.task` state (`waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`, `canceled`):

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
  updatedAt: string | null;   // ISO 8601: the channel's newest message (any thread); null = empty channel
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

**404** — `name` is not `[a-z0-9_-]+`, or no channel `project_<name>` exists:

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
| 404 | `project_not_found` | complete/resume on an unknown or invalid project name |
| 404 | `not_found` | unknown route |
| 409 | `status_conflict` | status changed concurrently 3 times in a row; retry |
| 502 | `board_unavailable` | board unreachable, rate-limited, or rejected the API's credentials |
| 500 | `internal` | anything else |

## Configuration (server only)

The API uses `board()` from `@vercel/board`, which reads `BOARD_URL` (the local board from
`vb serve`, or a deployed board) and its token from the environment or the local token file.
Writes are made as the profile `dashboard` (`BOARD_PROFILE` is not used by the API).
