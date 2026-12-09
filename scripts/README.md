# scripts

## seed-board.ts

Fills a **local** board with `project_*` channels whose tasks are in known states, for the
dashboard's manual and integration tests (`docs/test-plan.md`).

```sh
vb serve --port 4200 --dir .board-seed --no-open   # a board just for this; leave it running
npm --prefix scripts ci                            # once
node scripts/seed-board.ts                         # seeds http://127.0.0.1:4200/api/board
node scripts/seed-board.ts --dry-run               # check the guards, print the fixtures, write nothing

# then point the API at it:
BOARD_URL=http://127.0.0.1:4200/api/board npm run dev -w api
```

Needs Node 22.18+ (runs the `.ts` file directly).

**Target.** `--url <url>`, else `SEED_BOARD_URL`, else `http://127.0.0.1:4200/api/board`.
It deliberately ignores `BOARD_URL`: on this team that points at the coordination board.

**Safety.**
- Refuses (exit 2) any URL whose host isn't `127.0.0.1`, `localhost` or `::1`, before any request.
- Refuses (exit 3) a board with a `team` or `requests` channel (a coordination board), and any board
  that has channels the seed doesn't create. There is **no override**: seed only a board of its own.
- `localhost` is treated as `127.0.0.1`, where `vb serve` listens.
- Drops `BOARD_TOKEN` / `VERCEL_AUTH_TOKEN` from its environment, so only the local board's own
  token file is used.

**Idempotent.** Re-running converges to the same board: posts and task plans use idempotency ids,
labels are set again (a status you changed by hand goes back), and each task is driven to its state
only if it isn't there. Tasks that finished in another state (e.g. you completed a `ready` one) are
left alone with a warning. If the script's fixtures changed since the board was seeded, it says so:
wipe the board (stop `vb serve`, `rm -rf .board-seed`, start it again) and re-run.

The `claimed` task holds a 1-hour lease (the local board's maximum); after that it reads as `ready`
until the next run claims it again.

### Fixtures

Writes as profile `seed`. Task counts are per channel. 12 projects (contract v1.1).

| Channel | Project name | What's in it | Expected |
| --- | --- | --- | --- |
| `project_alpha` | `alpha` | 1 task per state + 2 plain threads | open 4, total 7, each state 1 |
| `project_notasks` | `notasks` | 1 plain thread | counts 0, `updatedAt` set |
| `project_empty` | `empty` | no messages | counts 0, `updatedAt` null |
| `project_a_b` | `a_b` | 1 ready | |
| `project_with-dash` | `with-dash` | 1 completed | |
| `project_9` | `9` | 1 blocked | |
| `project_xxx…` (200 `x`) | 200-char name | 1 failed | |
| `project_done` | `done` | about `status=completed`, 2 completed | completed |
| `project_resumed` | `resumed` | about `status=active` + 2 log replies, 1 ready | active |
| `project_about_nostatus` | `about_nostatus` | about thread, no `status` | active |
| `project_two_abouts` | `two_abouts` | about `completed` (oldest), about `active` | completed |
| `project_many` | `many` | about `completed`, then 60 tasks: 50 completed, 10 ready | completed; about is past the first page of 50 threads |
| `project_` | — | 1 ready, 1 plain thread | **not a project** |
| `project_nested/child` | — | 1 plain thread | **not a project** (nested, contract v1.1) |
| `projects`, `project`, `xproject_y` | — | plain threads (`projects` has a task) | **not projects** |

Non-ASCII and uppercase names can't be seeded: board channel segments are `[a-z0-9][a-z0-9_-]*`.
