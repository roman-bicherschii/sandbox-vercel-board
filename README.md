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

CI (`.github/workflows/ci.yml`) runs install, typecheck, test and build on every PR to `main`.
