# Project planning: roadmap, ADRs, requirements and flows

Objective: close the engineering phases missing before game logic (plan steps 2, 3 and 5 agreed in L1), as reviewable documents with an explicit status per decision.
Branch: `feat/data-ingestion` (docs only; they ship with the next push) · Delivery: ask-on-risk · Checks: structural readback (passive documentation).

## Specs

- **S1 — Dated roadmap (plan step 2).** `docs/roadmap.md`: milestones against the real 2027 calendar, each with scope, exit criteria and status `Proposed` until the user confirms. Plan step text: "Hoja de ruta con fechas según el calendario de 2027."
- **S2 — ADRs (plan step 3).** `docs/adr/NNNN-*.md`, one per stack decision, with Status (`Accepted` only for decisions the user made or explicitly accepted; otherwise `Proposed`), Context, Decision, Consequences, Alternatives considered. Plan step text: "ADRs del stack, con tu confirmación."
- **S3 — Non-functional requirements and user flows (plan step 5, documentation part).** `docs/product/requirements.md` (NFRs: privacy/GDPR, accessibility, i18n, performance, availability, security, fairness, data correctness, legal) and `docs/product/user-flows.md` (core flows + low-fidelity screen sketches), status `Proposed`. Plan step text: "Flujos de usuario y bocetos, recién después la lógica del juego." Missing phase as stated to the user: "Requisitos no funcionales. Diseñamos el juego, pero no el producto: privacidad (RGPD), accesibilidad, rendimiento, idiomas, flujos de usuario."

### Verified 2027 calendar facts (Leaguepedia, 2026-12-04)

- `LEC/2027 Season/Winter Season`: Bo3, 41 series, 2027-01-15 16:00 UTC → 2027-02-08 18:15 UTC. Week 1: 8 series (Jan 15–18), weeks 2–4: 11 series each (Thu–Mon).
- `LEC/2027 Season/Winter Playoffs`: starts 2027-02-27.
- LEC 2027 Spring, Spring Playoffs, Summer, Summer Playoffs: pages exist, no dates yet.
- LES 2027: only `LES/2027 Season/Promotion` (Sept 2026). No 2027 regular-season pages yet. In 2026 the LES Kick-off started 2026-02-13 and the Spring Split 2026-04-08.
- 2026 reference: LEC Versus 2026-01-17 → 02-08, Spring 03-28 → 05-10, Summer 07-24 → 08-30; LES Spring 04-08 → 05-21, Summer 07-14 → 08-13, Final Four 09-01.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| P1 | S1 | delegated `gentle-ai-worker`, parallel with P2/P3 | sonnet #medium | done (readback: dates and Status lines verified by parent grep) | f2d9e1e |
| P2 | S2 | delegated `gentle-ai-worker`, parallel with P1/P3 | haiku #high | done (statuses verified by parent grep; ADR 0006 inactivity fact verified on GitHub docs by parent) | see L4 |
| P3 | S3 | delegated `gentle-ai-worker`, parallel with P1/P2 | sonnet #high | done (parent check: 53/53 NFRs Proposed, 25 cited NFR ids all exist, F1–F7, U1–U11) | see L5 |

Route evidence: user goal "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador" (L2); three independent documents with disjoint edit surfaces, launched together. Plan step 4 (simulation/calibration) waits for the ingestion feature (T4) data.

## Log

- L1 (2026-12-04, user, approving the plan "1. AGENTS.md + CI … 2. Hoja de ruta con fechas según el calendario de 2027. 3. ADRs del stack, con tu confirmación. 4. Simulación y calibración con los datos de 2026. 5. Flujos de usuario y bocetos, recién después la lógica del juego."): "me parece bien el orden"
- L2 (2026-12-04, user goal): "avanza lo que puedas siguiendo ingenieria agentica y haciendo de orquestador"
- L5: P3 committed ad73d47 (docs/product/requirements.md: 53 NFRs; docs/product/user-flows.md: F1–F7, 4 mobile sketches, screen inventory, undecided rules U1–U11; game-design §11 now links them). All three planning documents are done; decisions pending from the user: roadmap confirmations (M2 alpha scope/date, M4 target, who pays Starter), Proposed ADRs 0003/0006/0007, U1–U11.
- L4: P1 roadmap committed f2d9e1e. P2 ADRs committed b8c3252: Accepted 0001 Node/TS, 0002 Render, 0004 Postgres (Neon Proposed inside), 0005 Leaguepedia, 0008 AGPL, 0009 testing; Proposed 0003 htmx/Fastify, 0006 GitHub Actions cron, 0007 Discord OAuth. Parent verified on GitHub docs that public repos' scheduled workflows are disabled after 60 days without activity and updated ADR 0006. Still unverified: Render Starter pricing/spin-down, Neon limits.
- L3: Step 1 done: AGENTS.md (d432247), CI (d6a4fcb). Push of `main` + `feat/data-ingestion` authorized by the user after the ingestion feature's T5 verification passes.
