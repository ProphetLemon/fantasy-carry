# 0006. Scheduled ingestion through a GitHub Actions cron

- Status: Accepted (confirmed by the maintainer on 2026-12-04)
- Date: 2026-12-04

## Context

Ingestion pulls results from Leaguepedia into our database (ADR 0005). It must run on a schedule. An in-process scheduler inside the web service would stop when Render's free service spins down (ADR 0002). Render cron jobs are paid.

`src/db/migrate.ts` originally took no advisory lock, so two migration runs at the same time could conflict. Since 2026-12-04 each migration runs under a per-schema transaction-level advisory lock and is re-checked inside it, so Render's start command and this workflow can migrate concurrently.

## Decision

Proposed:

- Ingestion is a separate CLI job: `npm run ingest` (`src/ingest/cli.ts`).
- A GitHub Actions workflow runs the CLI on a cron schedule.
- The workflow sets a `concurrency` group so that runs never overlap. This prevents concurrent migration and ingestion writes, since `migrate` has no lock.
- The database URL comes from a repository secret, never from the repository.

## Consequences

Positive:

- No recurring cost for scheduling.
- Ingestion does not depend on the web service being awake.
- Overlapping runs are blocked by configuration, not by hope.

Negative:

- GitHub Actions cron runs can start late; timing is best-effort.
- In a public repository, GitHub automatically disables scheduled workflows after 60 days without repository activity ([GitHub docs](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow), checked 2026-12-04). The off-season (October–December) can exceed that, so re-enable the workflow before the season starts or keep regular commits.
- The concurrency rule lives in the workflow. Any other place that runs migrations must respect it too.
- Secrets must be configured by the maintainer.

## Alternatives considered

- **In-process scheduler (for example `setInterval` in the web service):** lost on spin-down. Rejected.
- **Render cron jobs:** reliable, but paid. Not chosen for the free-first plan.
- **External cron service:** not evaluated in this record.
