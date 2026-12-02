# StudyCompanion

A local, single-user web app for deliberate practice on software-engineering concepts. You give it a topic, confirm an AI-proposed concept graph, take a two-wave calibration, and then play short mixed runs. Questions are generated and independently verified before they reach the UI. The concept map, mastery, and time/confidence statistics stay in Progress; runs hide concept names and correctness until the end.

## Run it

```powershell
npm.cmd install
npm.cmd run dev
```

Open `http://127.0.0.1:3000`. On Windows PowerShell, `npm` may be blocked by the execution policy for `npm.ps1`; use `npm.cmd` as shown. The dev and start scripts bind to `127.0.0.1` only. If your npm version blocks install scripts, approve the native SQLite build with `npm.cmd install-scripts approve better-sqlite3` and reinstall.

On first launch, open Settings, add an OpenAI-compatible or Anthropic provider, test the connection, and assign task slots. API keys are encrypted with AES-256-GCM.

### Secret source

`APP_SECRET` from `.env.local` is used to derive the encryption key. If it is absent, the app generates `data/secret.key` on first use and prints a warning. Deleting that file invalidates saved provider keys unless `APP_SECRET` is set.

```ini
# .env.local (optional but recommended)
APP_SECRET=replace-with-a-long-random-string
```

## Commands

```powershell
npm.cmd run dev        # local dev server on 127.0.0.1
npm.cmd run build      # production build
npm.cmd run start      # production server on 127.0.0.1
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test           # Vitest unit + lifecycle tests
npm.cmd run db:generate
```

`data/` contains the SQLite database and generated secret; it is git-ignored.

## What is implemented

- Topic intake: title, optional focus prompt, pasted notes, goal/pace; AI graph proposal; trim/add/confirm.
- Two-wave calibration of six items each, with no feedback until calibration completes.
- Run composition with due reviews, weak concepts, related concepts, stretch, interleaving, variety constraints, and bank-first reuse.
- Batch generation with strict Zod validation, independent per-item verification, fingerprint/Jaccard dedupe, per-item repair, bank fill, and abort if fewer than four verified items.
- Active-run projection that strips `answer_key`, concepts, rationales, explanations, and rubrics before the browser sees them.
- Run UI for MCQ, multi-select, numeric, short answer, ordering, conceptual, and coding items; confidence, one hint, give-up, quiet target time, autosave, and exact resume.
- Deterministic grading for auto-gradable formats; AI rubric grading for conceptual/coding items; grading retry that preserves answers.
- Elo ability, confidence modifiers, Brier calibration, Leitner boxes, time ratios/flags, mastery display, related-concept repair runs.
- XP, levels, forgiving streak with lazy display derivation and one freeze, badges, boss runs, personal bests.
- Coach note with exactly three plain-language sections plus score; resource search/curated fallback, caching, save/rate.
- Skill tree, stats drawer, activity heatmap, run history, topic management, export/import/reset.
- Dark-first UI with light mode, synthesized Web Audio SFX, reduced-motion behavior, and a no-death orb catcher during generation.

## Deliberate v1 limits

- No accounts, auth, cloud sync, leaderboards, or notifications.
- No URL/PDF/Markdown ingestion; v1 accepts a topic, focus prompt, and pasted notes.
- Coding answers are AI-reviewed against a rubric and a reference solution. Nothing is compiled, executed, or claimed to pass tests.
- No background scheduler. Streaks are derived from completed-run dates when the app opens.
- Binding to localhost is not authentication. Do not expose the server to a network without adding auth.
- Provider-native JSON modes are preferred where advertised, with a strict prompt + repair/retry fallback. A malformed batch falls back to per-item repair, then the verified bank.

## Layout

```text
app/                   routes, pages, and route handlers
components/            UI primitives, run/results/progress/minigame components
lib/ai/                provider adapters, JSON repair, schemas, tasks, cost guard
lib/runs/              composition, generation/verification, submission, serialization
lib/scheduler/         Elo, time signals, Leitner
lib/grade/             deterministic grading
lib/gamification/      XP, levels, streak, badges, boss
lib/db/                Drizzle schema, SQLite client, idempotent bootstrap
lib/services/          topics, progress, and shared server-side queries
drizzle/               generated Drizzle migration artifacts
tests/                 Vitest unit and lifecycle tests
```
