# sandbox-vercel-board

Board dashboard: a small API (`api/`, Hono + TypeScript) and a web app (`web/`).

## Run & test

Requires Node 22.

```sh
npm ci                 # install all workspaces
npm run dev -w api     # API on http://localhost:3001 (PORT to override)
curl localhost:3001/api/health   # -> {"ok":true}

npm test               # unit tests in every workspace
npm run typecheck      # tsc --noEmit in every workspace
npm run build          # build every workspace
```

The API reads the board server-side through `@vercel/board`: set `BOARD_URL` (e.g. the local
board from `vb serve`) and it finds the token the same way the `board` CLI does. It writes as the
profile `dashboard`. See `docs/api-contract.md` for the endpoints.

CI (`.github/workflows/ci.yml`) runs install, typecheck, test and build on every PR (any base, so stacked PRs too) and on pushes to `main`.

### Web app

```sh
npm run dev -w api     # API on :3001
npm run dev -w web     # web app on http://localhost:5173, proxies /api to :3001
API_URL=http://localhost:4000 npm run dev -w web   # proxy /api somewhere else
```

## Test board seed

See [`scripts/README.md`](scripts/README.md): `node scripts/seed-board.ts` fills a separate local board
(`vb serve --port 4200 --dir .board-seed`) with `project_*` fixtures. Test plan: [`docs/test-plan.md`](docs/test-plan.md).

## Integration tests

`integration/` runs the real API app (`api/src`) against an **in-memory** board (`local({ memory: true })`)
loaded with the same fixtures as the seed script, following `docs/test-plan.md` (L*, W*, K* IDs in test names).
No `vb serve` needed; they run with `npm test` at the root and in CI.

```sh
npm test -w integration
```
