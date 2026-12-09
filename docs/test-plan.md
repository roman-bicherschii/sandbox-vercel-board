# Board dashboard: test plan (request #2)

Board task #33, updated in #189. Based on the API contract **v1.1** (task #104, PR #9; v1 was task #23, PR #3).
Covers `GET /api/projects`, `POST /api/projects/:name/complete|resume`, and the web app that shows them.
Integration tests and PR review against this plan are task #35.

## Setup

Run every test against a **separate** local board, never the team's coordination board
(that one is also a `vb serve` on `127.0.0.1:4100`).

```sh
vb serve --port 4200 --dir .board-seed --no-open     # terminal 1: the test board
npm --prefix scripts ci && node scripts/seed-board.ts # seed it (idempotent)
BOARD_URL=http://127.0.0.1:4200/api/board npm run dev -w api
```

Automated: `npm test -w integration` runs the L/W/K scenarios against an in-memory board seeded with the
same fixtures (`seedBoard()` from `scripts/seed-board.ts`). Not automated: F* (web app; walked by hand with
Playwright), L14's exact `updatedAt` on Vercel's board, and K5 retry after a real 409 (unit-tested in `api/`).

Zero-projects cases use a fresh, unseeded board (`--dir` pointing at an empty folder).
The seed's fixtures are listed in `scripts/README.md`; IDs below (`S-…`) refer to them.

## Findings on the contract

All settled: C1–C4 and C6 are fixed in contract v1.1 (#104), C2 was decided by lead, and C5 needs no action.

| # | Finding | Resolution |
| --- | --- | --- |
| C1 | Board channel segments are `[a-z0-9][a-z0-9_-]*`. Names like `café`, `日本`, `Alpha` **cannot exist**: the contract's `project_café → café` example never happens. | **Fixed in v1.1:** names are `[a-z0-9_-]+`; anything else is 404 `project_not_found` without a board call. |
| C2 | A channel path can have `/`: `project_nested/child` is valid on the board. By the contract it's a project named `nested/child`, URL `nested%2Fchild`. Hono/Node may decode `%2F` before routing. | **Decided (lead): excluded.** Only single-segment `project_*` channels are projects; `nested%2Fchild` is 404. |
| C3 | The about thread must be found even when it isn't in the newest page of threads (the board's default page is 50, ordered by latest activity). | **Fixed in v1.1:** `kind=about` label query, every page. Seeded as `project_many`. |
| C4 | Task counts need every task in the channel, across pages (`tasks.list` with `state: "all"`, follow `cursor`). | **Fixed in v1.1:** `tasks.list` read to the end. `project_many` has 60 tasks. |
| C5 | `claimed` tasks whose lease ran out read as `ready` on the board. | No action: count what the board says. |
| C6 | About threads made by someone other than the API (another profile, a person) must count. The idempotency id `project-about` only dedupes the API's own writes. | **Fixed in v1.1:** found by label whoever posted it. Seeded about threads are written by the `seed` profile. |

## API: `GET /api/projects`

| ID | Scenario | Expect |
| --- | --- | --- |
| L1 | No channels at all (fresh board) | `200 {"projects":[]}` |
| L2 | Only non-project channels (`team`, `projects`, `project`, `xproject_y`, `project_nested/child`) | `200 {"projects":[]}` |
| L3 | Seeded board | Exactly the **12** seeded projects, sorted by name in code-point order: `9` < `a_b` < `about_nostatus` < `alpha` < … < `xxx…`. None of `project_`, `projects`, `project`, `xproject_y`, `project_nested/child` |
| L4 | `project_alpha`: one task in each state + 2 plain threads | `waiting 1, ready 1, claimed 1, blocked 1, completed 1, failed 1, canceled 1, open 4, total 7`; plain threads not counted. Assumes a seed run within the last hour: the `claimed` lease then lapses and it reads `ready` until the next run |
| L5 | `project_notasks`: messages, no tasks | all counts 0, `updatedAt` set, `status active`, `statusChangedAt null` |
| L6 | `project_empty`: channel with no messages | all counts 0, `updatedAt null`, `statusChangedAt null`, `status active` |
| L7 | `project_done`: about `status=completed` | `status completed`, `statusChangedAt` = newest message in the about thread; about thread not in `taskCounts` |
| L8 | `project_resumed`: about `status=active`, log of 2 replies | `status active`, `statusChangedAt` = 2nd log reply's time |
| L9 | `project_about_nostatus`: about thread, no `status` label | `status active`, `statusChangedAt` = about root time (not null) |
| L10 | `project_two_abouts`: oldest `completed`, newer `active` | `status completed` (oldest wins) |
| L11 | `project_many`: 60 tasks + about `completed` buried past 50 threads | `completed 50, ready 10, total 60`; `status completed` (C3, C4) |
| L12 | Names: `a_b`, `with-dash`, `9`, 200-char name | `name` is the channel minus `project_`, unchanged; long name not truncated |
| L13 | `project_` (empty name) has a task; `project_nested/child` (nested) has a thread | Neither is listed |
| L14 | `updatedAt` | Latest message in any thread of the channel, replies included; ISO 8601 with `Z` |
| L15 | Board down (stop `vb serve`) | `502 board_unavailable`; message has no URL, token or stack |
| L16 | Board rejects the token (wrong `BOARD_TOKEN`) | `502 board_unavailable` |
| L17 | Response headers | `Content-Type: application/json; charset=utf-8` on 200 and on every error |
| L18 | No secrets | No response body or header contains `BOARD_TOKEN`, a JWT (`eyJ…`), or the board URL's token file path. Grep every response in the suite |
| L19 | Query params (`?limit=1`, `?status=x`) | Ignored, same as no params |
| L20 | Unknown route `GET /api/project`, `GET /api/projects/alpha` | `404 not_found` with the error shape |

## API: `POST /api/projects/:name/complete` and `/resume`

| ID | Scenario | Expect |
| --- | --- | --- |
| W1 | Complete an active project with no about thread (`project_a_b`) | `200 changed:true`, `status completed`; one `kind=about` root now exists with `status=completed` and a `Marked completed.` reply; `statusChangedAt` = that reply |
| W2 | Complete it again | `200 changed:false`; no new about thread, no new reply |
| W3 | Resume it | `200 changed:true`, `status active`; `Marked active.` reply added |
| W4 | Resume again | `200 changed:false`, nothing written |
| W5 | Resume a never-marked project (`project_notasks`) | `200 changed:false`, `status active`; **no** about thread created |
| W6 | Complete `project_about_nostatus` (about exists, no label) | `200 changed:true`; label set on the existing about root, no second root |
| W7 | Complete/resume `project_two_abouts` | Acts on the oldest about root only; newer one untouched |
| W8 | Complete `project_many` (already completed, about past page 1) | `200 changed:false` (fails if C3 isn't handled: it would create a 2nd about thread) |
| W9 | `project` object in the response | Same shape and values as that project in `GET /api/projects` right after |
| W10 | Unknown name (`gamma`) | `404 project_not_found`, message names the project |
| W11 | Empty name: `/api/projects//complete`, `/api/projects/%20/complete` | `404 project_not_found`, never 500 |
| W12 | Names the board can't hold: `caf%C3%A9`, `Alpha`, `a.b`, `a%20b`, `a%00b` | `404 project_not_found` (C1), no board call; never 500/502, never a write to another channel. (`..`/`%2e%2e` are normalized away by the router: `404 not_found`) |
| W13 | Name with `project_` prefix (`project_alpha`) | `404` (it would be channel `project_project_alpha`) |
| W14 | Bad encoding: `%E0%A4%A` | `404` or `400`, never 500 |
| W15 | Nested `nested%2Fchild` | `404 project_not_found` (C2: nested channels aren't projects) |
| W16 | Non-project channels by name: `../team`, `team` | `404`, `team` channel untouched |
| W17 | Body ignored: send `{"status":"active"}` to `/complete`, invalid JSON, `text/plain` | Still completes; no 400/500 |
| W18 | Other methods: `GET`/`PUT`/`DELETE` on `/complete` | `404 not_found` |
| W19 | Board down during write | `502 board_unavailable`; status unchanged |
| W20 | Task counts unaffected | Complete/resume doesn't change any task's state or the counts |

### Concurrency

| ID | Scenario | Expect |
| --- | --- | --- |
| K1 | 10 parallel `complete` on a project with no about thread | All `200`; exactly one `changed:true`; exactly **one** `kind=about` root; one `Marked completed.` reply |
| K2 | 10 parallel `complete` on a project with an about thread | All `200`, one `changed:true` |
| K3 | 5 `complete` + 5 `resume` in parallel | Every answer is `200` or `409 status_conflict`; final status equals the last `changed:true` write's; log replies alternate consistently with the label history |
| K4 | Label changed by hand (`vb label`) between the API's read and write | API re-reads; ends `200` with the correct `changed` |
| K5 | Retry after a `409` | `200` |

## Web app

| ID | Scenario | Expect |
| --- | --- | --- |
| F1 | Zero projects | Empty state message, no table/grid errors |
| F2 | Seeded board | All 12 projects, same order as the API; non-projects (incl. `nested/child`) absent |
| F3 | Counts | Every number matches the API (spot-check `alpha`, `many`, `empty`) |
| F4 | Status | Completed projects visibly marked; `Complete` shown for active, `Resume` for completed |
| F5 | Click Complete | Button disabled while pending; row updates to completed from the response (no full reload needed); double-click sends at most one effective change |
| F6 | API 404 / 409 / 502 / network error | Readable error shown, row state reverts or stays correct, page usable; 409 offers retry |
| F7 | Names | 200-char name and `with-dash` render without breaking the layout; URL uses `encodeURIComponent` (harmless: v1.1 names need no encoding) |
| F8 | Dates | `updatedAt`/`statusChangedAt` `null` shown as "—"/"never", not "Invalid Date" or 1970 |
| F9 | Board down at load | Error state with retry, not a blank page |
| F10 | Two tabs | Complete in tab A, refresh tab B: B shows completed |
| F11 | Secrets | Network tab: the browser only calls `/api/*`; no request goes to the board, no token in JS bundle or responses |
| F12 | Accessibility | Buttons are `<button>` with text labels, reachable by keyboard; status not by color alone |

## Out of scope for v1

Paging of `GET /api/projects`, auth on the dashboard itself, deployed (non-local) boards.
