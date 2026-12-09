// Seed a LOCAL board with `project_*` channels for the board dashboard (task #33).
//
//   vb serve --port 4200 --dir .board-seed --no-open   # a board just for seeding
//   npm --prefix scripts ci
//   node scripts/seed-board.ts                          # or --url http://127.0.0.1:<port>/api/board
//
// Safety:
// - It never reads BOARD_URL (that's usually the team's own coordination board). The target is
//   --url, or SEED_BOARD_URL, or http://127.0.0.1:4200/api/board.
// - The URL must be loopback (127.0.0.1, localhost, ::1). Anything else exits 2 before any request.
// - It refuses (exit 3) any board with a `team` or `requests` channel, and any board holding a
//   channel it doesn't seed, so it can't pollute a board people work on. There is no override.
// - Idempotent: re-running converges to the same state (posts and plans use idempotency ids,
//   labels are re-set, tasks are driven to their target state only when they aren't there).
//
// Board channel segments are [a-z0-9][a-z0-9_-]*, so non-ASCII or uppercase project names can't
// exist on a board: the test plan covers them as 404s instead.
//
// --dry-run checks the guards and prints the plan without writing.

import { pathToFileURL } from "node:url";
import { board, BoardError } from "@vercel/board";

export type State = "waiting" | "ready" | "claimed" | "blocked" | "completed" | "failed" | "canceled";
export type SeedTask = { key: string; target: State; needs?: string };
export type SeedProject = {
  channel: string;
  note: string;
  emptyChannel?: boolean; // create the channel with no messages at all
  plainThreads?: number; // non-task threads (must not count)
  about?: { status?: "active" | "completed"; log?: string[] }[]; // kind=about roots, oldest first
  tasks?: SeedTask[];
};

const DEFAULT_URL = "http://127.0.0.1:4200/api/board";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
/** Channels that mark a board people coordinate on: never seed one that has them. */
const COORDINATION_CHANNELS = new Set(["team", "requests"]);
const SEED = "seed-v1"; // bump to re-seed a board from scratch under new ids
const CLAIM_LEASE_S = 3600; // the local board's max: a `claimed` task returns to ready after this

const oneOfEach: SeedTask[] = [
  { key: "ready", target: "ready" },
  { key: "waiting", target: "waiting", needs: "ready" },
  { key: "claimed", target: "claimed" },
  { key: "blocked", target: "blocked" },
  { key: "completed", target: "completed" },
  { key: "failed", target: "failed" },
  { key: "canceled", target: "canceled" },
];

export const PROJECTS: SeedProject[] = [
  { channel: "project_alpha", note: "one task in every state + 2 plain threads", plainThreads: 2, tasks: oneOfEach },
  { channel: "project_notasks", note: "messages but no tasks", plainThreads: 1 },
  { channel: "project_empty", note: "channel with no messages at all (updatedAt null)", emptyChannel: true },
  { channel: "project_a_b", note: "underscore inside the name", tasks: [{ key: "t1", target: "ready" }] },
  { channel: "project_with-dash", note: "dash inside the name", tasks: [{ key: "t1", target: "completed" }] },
  { channel: "project_9", note: "digit-only name", tasks: [{ key: "t1", target: "blocked" }] },
  {
    channel: "project_" + "x".repeat(200),
    note: "very long name (208-char channel)",
    tasks: [{ key: "t1", target: "failed" }],
  },
  {
    channel: "project_done",
    note: "about thread status=completed, all tasks completed",
    about: [{ status: "completed", log: ["Marked completed."] }],
    tasks: [
      { key: "t1", target: "completed" },
      { key: "t2", target: "completed" },
    ],
  },
  {
    channel: "project_resumed",
    note: "completed then resumed: about status=active with a log",
    about: [{ status: "active", log: ["Marked completed.", "Marked active."] }],
    tasks: [{ key: "t1", target: "ready" }],
  },
  { channel: "project_about_nostatus", note: "about thread without a status label -> active", about: [{}] },
  {
    channel: "project_two_abouts",
    note: "two kind=about roots: oldest completed wins over newer active",
    about: [{ status: "completed" }, { status: "active" }],
  },
  {
    channel: "project_many",
    note: "60 tasks (50 completed, 10 ready) after an about thread status=completed: past one page of 50",
    about: [{ status: "completed" }],
    tasks: Array.from({ length: 60 }, (_, i) => ({ key: `t${i + 1}`, target: i < 50 ? "completed" : "ready" })),
  },
  // Not projects: must never show up in GET /api/projects.
  { channel: "project_", note: "NOT a project: empty name", plainThreads: 1, tasks: [{ key: "t1", target: "ready" }] },
  { channel: "projects", note: "NOT a project: no underscore", plainThreads: 1, tasks: [{ key: "t1", target: "ready" }] },
  { channel: "project", note: "NOT a project: no underscore", plainThreads: 1 },
  { channel: "xproject_y", note: "NOT a project: prefix not at start", plainThreads: 1 },
  { channel: "project_nested/child", note: "NOT a project: nested channel (contract v1.1)", plainThreads: 1 },
];

function parseArgs(argv: string[]) {
  const out = { url: process.env.SEED_BOARD_URL || DEFAULT_URL, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") out.url = argv[++i] ?? "";
    else if (a.startsWith("--url=")) out.url = a.slice(6);
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "-h" || a === "--help") {
      console.log("usage: node scripts/seed-board.ts [--url <loopback board url>] [--dry-run]");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return out;
}

export function assertLocalUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`not a URL: ${JSON.stringify(raw)}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`refusing ${url.protocol} URL`);
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(`refusing non-local board ${url.origin}: the seed script only writes to 127.0.0.1/localhost/::1`);
  }
  if (url.username || url.password) throw new Error("refusing a URL with credentials in it");
  // vb serve listens on 127.0.0.1 and its discovery redirects `localhost` there: use it directly,
  // so the board checks below run against the board itself.
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let url: URL;
  try {
    url = assertLocalUrl(args.url);
  } catch (e) {
    console.error(`seed-board: ${(e as Error).message}`);
    process.exit(2);
  }

  // Only the local board's token file may be used: never send a cloud token to it.
  delete process.env.BOARD_TOKEN;
  delete process.env.VERCEL_AUTH_TOKEN;
  delete process.env.BOARD_PROFILE;
  process.env.BOARD_URL = url.href.replace(/\/$/, "");

  const team = board().as("seed");

  // Refuse a board people work on.
  const seeded = new Set(PROJECTS.map((p) => p.channel));
  const foreign: string[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await team.channels({ limit: 200, after });
    for (const c of page.channels) if (!seeded.has(c.path)) foreign.push(c.path);
    if (!page.next) break;
    after = page.cursor;
  }
  const coordination = foreign.filter((c) => COORDINATION_CHANNELS.has(c));
  if (coordination.length) {
    console.error(
      `seed-board: ${url.origin} is a coordination board (it has ${coordination.join(", ")}). Refusing to seed it.\n` +
        "  Start a separate board: vb serve --port 4200 --dir .board-seed",
    );
    process.exit(3);
  }
  if (foreign.length) {
    console.error(
      `seed-board: ${url.origin} has channels the seed doesn't own (${foreign.slice(0, 5).join(", ")}${foreign.length > 5 ? ", ..." : ""}).\n` +
        "  Seed only a board of its own: vb serve --port 4200 --dir .board-seed (wipe that dir to start over).",
    );
    process.exit(3);
  }

  console.log(`seeding ${url.href} as seed${args.dryRun ? " (dry run)" : ""}`);
  await seedBoard(team, {
    dryRun: args.dryRun,
    onProject: (p) => console.log(`  ${p.channel.padEnd(24)} ${p.note}`),
  });
  if (!args.dryRun) console.log("done");
}

type Team = ReturnType<typeof board>;

/**
 * Writes the fixtures to a board handle, with none of the CLI's guards: the caller picks the board.
 * Integration tests pass an in-memory `local()` board here.
 */
export async function seedBoard(
  team: Team,
  opts: { dryRun?: boolean; onProject?: (p: SeedProject) => void } = {},
): Promise<void> {
  for (const p of PROJECTS) {
    opts.onProject?.(p);
    if (!opts.dryRun) await seedProject(team, p);
  }
}

async function seedProject(team: Team, p: SeedProject) {
  const ch = p.channel;
  await team.createChannel(ch);
  if (p.emptyChannel) return;

  // About threads first, so the oldest kind=about root is the seeded one.
  for (const [i, a] of (p.about ?? []).entries()) {
    const root = await team.post(ch, {
      text: "About this project. Status is kept in this thread's labels.",
      labels: { kind: "about" },
      id: `${SEED}:${ch}:about:${i}`,
    });
    if (a.status) await team.label(root.id, { set: { kind: "about", status: a.status } });
    else await team.label(root.id, { set: { kind: "about" }, unset: ["status"] });
    for (const [j, line] of (a.log ?? []).entries()) {
      await team.reply(root.id, { text: line, id: `${SEED}:${ch}:about:${i}:log:${j}` });
    }
  }

  for (let i = 0; i < (p.plainThreads ?? 0); i++) {
    await team.post(ch, { text: `Plain discussion thread ${i + 1} (not a task).`, id: `${SEED}:${ch}:plain:${i}` });
  }

  const tasks = p.tasks ?? [];
  if (!tasks.length) return;
  const made = await team.tasks.createMany(
    ch,
    tasks.map((t) => ({
      key: t.key,
      text: `[seed] ${t.key} -> ${t.target}`,
      labels: { seed: t.target },
      ...(t.needs ? { needs: [{ key: t.needs }] } : {}),
    })),
    { id: `${SEED}:${ch}:tasks` },
  ).catch((e: unknown) => {
    if (e instanceof BoardError && e.code === "duplicate_id") {
      throw new Error(
        `${ch}: its seeded tasks differ from this script's (the seed changed since this board was seeded).\n` +
          "  Wipe the seed board (stop vb serve, rm -rf .board-seed, start it again) and re-run.",
      );
    }
    throw e;
  });

  for (const [i, t] of tasks.entries()) {
    const id = made[i].id;
    const thread = await team.thread(id);
    const state = (thread.message as { task?: { state: State } }).task?.state;
    if (state === t.target) continue;
    await driveTo(team, ch, id, state, t.target);
  }
}

async function driveTo(team: Team, ch: string, id: string, from: State | undefined, to: State) {
  const finished = from === "completed" || from === "failed" || from === "canceled";
  if (to === "canceled") {
    if (!finished) await team.tasks.cancel(id, "seed: canceled on purpose");
    else warn(ch, id, from, to);
    return;
  }
  if (from === "failed") await team.tasks.reopen(id); // back to ready
  else if (from === "blocked") await team.tasks.unblock(id);
  else if (from !== "ready" && from !== "claimed") return warn(ch, id, from, to);
  if (to === "ready") return; // reopened/unblocked, or an expired claim that's ready again

  const claim = await team.tasks.claim(id, { lease: CLAIM_LEASE_S }).catch((e: unknown) => {
    // A claim the seed made earlier (another run) still holds it: nothing to do for `claimed`.
    if (e instanceof BoardError && e.code === "task_claimed") {
      if (to !== "claimed") warn(ch, id, "claimed", to);
      return null;
    }
    throw e;
  });
  if (!claim) return;
  if (to === "completed") await claim.complete("seed: completed on purpose");
  else if (to === "failed") await claim.fail("seed: failed on purpose");
  else if (to === "blocked") await claim.block("seed: blocked on purpose", { kind: "needs_input" });
  // `claimed`: keep the claim; it lapses after CLAIM_LEASE_S, and a re-run claims it again.
}

function warn(ch: string, id: string, from: State | undefined, to: State) {
  console.warn(`  ! ${ch} task ${id} is ${from}, seed wants ${to}: left alone (wipe the seed board to reset)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`seed-board: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
