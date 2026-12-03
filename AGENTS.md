<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# StudyCompanion — agent context

Local, single-user learning app. A learner enters a topic, confirms an AI-proposed concept graph, does a two-wave calibration (2 × 6 items), then plays short mixed runs (5–8 items). Runs deliberately hide concept names and correctness until results; the concept map/stats live only in Progress. Full approved plan: `C:\Users\FuadFaruk\.local\share\kilo\plans\1796225818890-studycompanion-plan.md`. Read this file before the plan; read the plan only when changing product behavior.

## Stack and commands

Next.js 16 (App Router, Turbopack) · React 19 · TypeScript strict · Tailwind v4 · shadcn-style local UI primitives · SQLite via Drizzle + better-sqlite3 · Zod · Vitest.

Windows/PowerShell: use `npm.cmd` (`npm.ps1` is blocked by execution policy). Shell pipelines (`|`, `;`, `&`, `>`) are often denied — use the Read/Grep/Glob tools instead of composing commands.

```powershell
npm.cmd run dev        # 127.0.0.1:3000
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test           # vitest run
npm.cmd run build
npm.cmd run db:generate
```

All four gates (`lint`, `typecheck`, `test`, `build`) pass as of the last session. Keep them passing.

## Where things live

- `app/api/**/route.ts` — all server endpoints. Dynamic route `params` are async (`const { id } = await ctx.params`), and typed via the generated `RouteContext<'/path'>` helper. Pages use `PageProps<'/path'>`.
- `lib/db/client.ts` — SQLite singleton, WAL + foreign keys, and an idempotent hand-written `DDL` that creates/updates tables at startup. This, `lib/db/schema.ts`, and `drizzle/0000_*.sql` currently coexist; DDL is the runtime source of truth (the generated migration is not applied automatically).
- `lib/db/schema.ts` — Drizzle tables + shared types (`CompositionSlot`, `RunConfig`, `Confidence`, etc.).
- `lib/crypto.ts` — AES-256-GCM for provider/search keys. Key source: `APP_SECRET` if set, else generated `data/secret.key`.
- `lib/ai/` — `provider.ts` (task-slot resolution + fallback chain + `runTask`/`runTaskJson`), `openai.ts` / `anthropic.ts` adapters, `json.ts` (fence/brace extraction + trailing-comma repair), `schemas.ts` (Zod for every AI response), `cost.ts` (estimate + 30-day budget guard), `tasks/*` (planner, generator, verifier, grader, coach, resources) with prompts in `tasks/prompts.ts`.
- `lib/runs/compose.ts` — run plans: practice, calibration waves, repair, boss. Enforces ≤2 per concept, no adjacent duplicates, due-review priority, bank-first slots.
- `lib/runs/generate.ts` — `prepareRun`: bank reuse → batch generate → per-item verify → dedupe (fingerprint + Jaccard 0.85) → per-item repair → bank fill → abort below minimum. Never persists unverified items.
- `lib/runs/serialize.ts` — the only place active-run items are projected to the client. Strips `answer_key`, explanation, rationale, rubric, concept; shuffles ordering payload server-side.
- `lib/runs/submit.ts` — grading (deterministic then batched AI), Elo/Leitner/time updates, XP/streak/badges, coach + resources, run completion. Returns `SubmitSummary`.
- `lib/scheduler/` (elo, time, srs `time`), `lib/grade/deterministic.ts`, `lib/gamification/` (xp, levels, streak, badges, boss), `lib/services/` (topics, progress reads).
- `app/page.tsx` home, `app/topics/new`, `app/topics/[id]/calibrate`, `app/runs/[id]` + `run-experience.tsx`, `app/runs/[id]/results`, `app/progress`, `app/settings`.
- `components/ui/*` primitives; `components/run/question-input.tsx` all formats; `components/minigame/orb-catcher.tsx`; `components/sfx.ts` Web Audio.

## Product rules that must not regress

1. `items.answer_key_json` and concept names never reach the client before results. Route through `publicRunItem`/`getActiveRun`; never return raw item rows from an active-run endpoint.
2. No correctness feedback during a run or between calibration waves. Calibration wave 1 awards no XP or badges and is excluded from history/personal bests.
3. Give-up exists on every item, skips the question, and reveals only at results.
4. Repair drills related concepts (prerequisite/sibling/misconception), never the exact missed item — source-run item IDs are excluded during generation and bank fill.
5. Every stored item passed verification; generation falls back batch → repair → bank → abort (minimum 4 for practice, 6 calibration/boss, 3 repair).
6. Autosave on every change plus a 5s tick; resume restores answers, confidence, hint/give-up state, elapsed time, and opens the first unanswered item.
7. Submit is atomically claimed (`status: grading`); never double-award XP.
8. Budget is enforced server-side at each AI call site (`assertBudget`), not just displayed.
9. Streaks are derived lazily from completed-run local dates + `profile.last_run_date` on app open; no scheduler/cron. One freeze after 7 days.
10. Boss becomes available after 5 non-calibration runs since the last boss, or 3 mastered concepts for the *first* boss only. Enforce eligibility in `createRun` if you touch this.
11. Local-only posture: no auth by design. Do not add public exposure. Security hardening that does not affect UX is intentionally deferred (user declined).

## Data/model conventions

- One active topic at a time (`topics.status='active'`, `settings.active_topic_id`); XP/level/streak are global.
- `run_items` is the attempt log. Timestamps are epoch milliseconds (UTC) integers.
- Grading scale 0–3; "correct" for scheduling/XP is `grade >= 2`. Elo: θ starts 1000 (600–1800), difficulty→Elo `{1:800,2:950,3:1100,4:1300,5:1500}`, `K=24`, guess-correct halves positive delta, confident-wrong ×1.25. Mastery `clamp((θ−700)/900)`.
- Leitner boxes 1/3/7/21 days; correct→+1 box, wrong→box 1, partial stays due tomorrow.
- XP: `10 + 4·correct + Σdifficulty(correct) + 5 hint-free + 10 boss + min(15, miniGame)`.
- `data/` (SQLite, WAL, `secret.key`) is git-ignored; deleting `secret.key` invalidates saved provider keys unless `APP_SECRET` is set.

## Known deferred work (do not "fix" unprompted)

- URL/PDF/Markdown ingestion and code execution/tests are v1.1; keep `lib/ai/tasks/*` and the grader interface open to a hidden-test grader.
- Security hardening declined by the user for now: import/reset CSRF + origin checks, excluding key ciphertext from exports, import validation of provider base URLs, APP_SECRET rotation/migration, consolidating DDL with Drizzle migrations, cwd-independent data dir.
- Performance suggestions accepted as-is: full `concept_state` scans in a few services, per-topic N+1 in `listTopicSummaries`, 5s autosave tick.
- `AiProvider.stream` is implemented but currently unused; the `/api/progress` GET route is unused (page reads `getProgressData()` directly).
- Tests are unit/integration with mock providers; no live-provider E2E is committed. A local mock OpenAI server was used manually for an end-to-end smoke test and then removed.
