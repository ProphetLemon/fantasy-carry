# Coach card: team title with the head coach (or the coaching staff)

Objective: the coach / team card keeps the team as its title (it scores team results) and shows the head coach as a subtitle only when the data agrees; otherwise the coaching staff from the tournament roster; otherwise nothing.
Branch: `feat/coach-card` (from `main`) · Delivery: ask-on-risk (forecast ~350 authored lines) · Runner: `node --test`.

## Specs

User (verbatim): "para el entrenador no sería mejor poner el nombre del entrenador? pregunta honesta" → "investiga primero" → after the research, "me gusta tu propuesta". The accepted proposal: team as title; "Entrenador: <name>" only if the roster changes and the tournament roster agree; if they disagree or the post is vacant, show the coaching staff from the roster, or nothing.

- **S1 — Ingest head-coach changes.** From Leaguepedia `RosterChanges` (verified fields: `Player`, `Team`, `Role`, `Direction` = `Join`/`Leave`, `Date_Sort`), for the teams of each ingested tournament, store the events whose `Role` is `Head Coach` (keep the role text so other staff roles can be added later). Resolve `Player` to the canonical player page with the existing `PlayerRedirects` resolution (players are identified by `leaguepedia_page`, never display names). Idempotent like the rest of the ingestion.
- **S2 — Head coach at a date.** Replay a team's events up to a date (events on the same date: `Leave` before `Join`); the head coach is the single player left; zero or several → none.
- **S3 — Agreement rule.** The subtitle "Entrenador: <display name>" is shown only if the head coach at the week's lock date (or now when there is no lock) is also listed with role `Coach` in that tournament's roster for that team. Otherwise, if the tournament roster lists coaches for the team, show "Cuerpo técnico: A · B · C" (display names, roster order); otherwise only the team name.
- **S4 — Display.** The coach slot of the lineup builder and of the results page shows the team name as the title and the subtitle per S3; en/es catalog strings; the coach card keeps no champion art.

Verified examples (Leaguepedia, 2026-12-04): G2 head coach events → Mithy joined 2026-11-30 (also in the 2027 Winter roster as Coach: Duffman, Mithy, Pad) → "Entrenador: Mithy"; Team Heretics → events say Nukeduck, but the 2027 Winter roster lists Kamikaze, Lopon → mismatch → "Cuerpo técnico: Kamikaze · Lopon"; Karmine Corp, Shifters, Vitality → vacant (last event is a Leave).

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| K1 | S1–S4 | delegated `gentle-ai-worker` (one unit: ingestion + rule + display) | sonnet #high | done (26 new tests; suite 514/514) | see L4 |

## Log

- L1 (2026-12-04, user): "para el entrenador no sería mejor poner el nombre del entrenador? pregunta honesta"
- L2 (user): "investiga primero". Research: `TournamentPlayers` only has role `Coach` (2–4 per team, no head-coach marker; `N_PlayerInTeam` gives order only); `RosterChanges` has `Head Coach` / `Assistant Coach` / `Head Analyst` with Join/Leave dates; replaying head-coach events since 2025-09 resolves 7/10 LEC teams, 3 vacant, and Team Heretics disagrees with its 2027 roster.
- L3 (user): "me gusta tu propuesta".
- L5 (2026-12-04, user: "sí"): pushed `feat/coach-card` to `main` (5c9747b → 3985b99; suite 514/514 before push). Parent waited ~3 min for Render's start command to apply migration 006 before dispatching `Ingest` (the migrator has no advisory lock, so concurrent migrate runs could collide): run 47387872012 "No pending migrations", LEC 2027 and LES 2027 succeeded, 0 warnings; CI 3985b99 success. Follow-up proposed to the user: a Postgres advisory lock in `migrate`.
- L4: K1 done: migration 006 `staff_changes` (PK team, role, date, direction, player; per-team per-role replace each run), ingestion of `Head Coach` events with redirect resolution, `headCoachAt`, `coachSubtitle`, `loadCoachSubtitles`, en/es `coach.head` / `coach.staff`. Live dev ingest (run 8): 160 staff rows; Winter 2027 subtitles: G2 "Mithy", GIANTX "Guilhoto", KOI "Melzhet" (head); Heretics staff "Kamikaze · Lopon" (mismatch); Fnatic, KC, NAVI, SK, Shifters, Vitality team only (no coaches in the Winter roster yet, even where events name a head coach). Discoveries: `RosterChanges.Date_Sort` is `YYYY-MM-DD 00:00:00`; querying `Date` or `Tournaments` on `RosterChanges` throws an MWException. Limitation: the subtitle appears after saving (select options stay plain team names) until the redesign's card-list picker.
