# 0002. Hosting on Render

- Status: Accepted
- Date: 2026-12-04

## Context

The user's original idea was to deploy on render.com. Render's free tier has limits that matter for a season-long game:

- A free web service spins down after 15 minutes idle; the next request waits about 1 minute for a cold start.
- Free PostgreSQL expires after 30 days (see ADR 0004).
- Free plans block SMTP ports (see ADR 0007).

## Decision

Host the single web service on Render. Do not use Render's free PostgreSQL for the season (ADR 0004).

For the season, the recommended plan is **Starter** (about 7 USD per month, as stated in `docs/game-design.md` §9). Confirm current pricing and the spin-down behaviour on Render's plan page before purchase.

## Consequences

Positive:

- Git-based deploys for one service, with no separate infrastructure to operate.
- The paid plan avoids the free-tier spin-down and cold start (to verify on Render's current plan page).

Negative:

- Recurring cost for the season, about 7 USD per month on Starter.
- Scheduled ingestion does not run on Render: Render cron jobs are paid, so ingestion runs elsewhere (ADR 0006).
- Plan choice is **pending**: the user has not yet confirmed the Starter plan. The ADR status covers the hosting provider only.

## Alternatives considered

- **Stay on the free tier:** no cost, but the spin-down delays first requests and the free database expires after 30 days.
- **Other hosts (VPS, other PaaS):** not evaluated in this record.
