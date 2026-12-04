# M4 — Public beta (LEC 2027 Spring + LES 2027)

Objective: open the game to the public for the Spring splits (docs/roadmap.md M4): private leagues among friends, privacy policy and data export, and a public-launch checklist; public sign-up only after Riot's approval.
Branch: `feat/m4-public-beta` (from `main` 19ea66d + one docs commit) · Delivery: `ask-on-risk` · Runner: `node --test` (`npm test`), Postgres via `createTestDb()`.

## Specs

User decisions (verbatim, question tool, 2026-12-05): M4 scope "Confirmar M4 tal cual (Recommended)"; privacy contact "Correo del proyecto (Recommended)"; league rules "Aceptar todo como está (Recommended)".

- **S1 — Private leagues.** Rules L1–L8 as proposed to and accepted by the user (verbatim):
  - L1 "Cada liga pertenece a una competición (LEC o LES). La puede crear cualquier miembro de esa competición, que queda como dueño."
  - L2 "Se entra con un enlace de invitación que lleva un código aleatorio. El dueño puede regenerarlo, y entonces el enlace viejo deja de funcionar. Si quien lo abre no está en la competición, al aceptar también se une a ella."
  - L3 "Hasta 20 miembros por liga, y cada persona puede estar en 5 ligas por competición como máximo."
  - L4 "Mismos puntos que el ranking general: no hay alineación aparte, la liga solo filtra la clasificación (semanal y de temporada) a sus miembros. Las ligas no dan recompensas extra, para que no se puedan explotar."
  - L5 "Nombre de 3 a 40 caracteres, en texto plano, que solo ven los miembros. Así no hace falta moderar nombres públicos. El dueño puede cambiarlo."
  - L6 "Un miembro puede irse, y el dueño puede expulsar. Si el dueño se va, la liga pasa al miembro más antiguo; si se va el último, la liga se borra."
  - L7 "Al borrar la cuenta, salís de todas tus ligas, y las que eran tuyas pasan a otro miembro con la regla L6."
  - L8 "Las páginas de una liga solo las ven sus miembros. El ranking general no cambia."
- **S2 — Privacy policy page (NFR-PRIV-2).** Reachable from the footer of every page and from the sign-in screen, in English and Spanish; lists data stored, purpose, legal basis, retention, processors (hosting, database, sign-in providers), user rights and a contact address. Legal basis accepted by the user: performance of the contract (GDPR art. 6(1)(b)) for the account and the game; legitimate interest (art. 6(1)(f)) for security logs and the welcome-pack identity hash. Contact: a project email address the user will create ("Correo del proyecto"); until provided, the page shows it as pending and the public launch is blocked (S4). Must match what the code actually stores (accounts, identities, sessions, lineups, collection, inventory, packs, welcome-claim hashes, leagues) and NFR-PRIV-5/6/7.
- **S3 — Data export (NFR-PRIV-4).** "A signed-in user can download all their data (profile, per-competition cards, items, packs, lineups, scores) as a machine-readable JSON file from the Account page" — plus their league memberships (S1). Only the requester's own data.
- **S4 — Public-launch checklist.** Public sign-up = unsetting `ALPHA_INVITE_CODE` in Render, only after: Riot approval of App ID 917712, privacy contact published (S2), Spring dates and rosters on Leaguepedia, paid compute plan. Documented as a checklist in docs/roadmap.md M4.
- **S5 — LES 2027 and Spring readiness.** Depends on Leaguepedia publishing LES 2027 and LEC Spring tournaments (none on 2026-12-05): ingestion, item catalog (workflow "Item catalog"), competition cards. Blocked by data.

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| M4-1 | S1 services (migration 009, `src/leagues`, caps, ownership, deletion) | delegated, parallel with M4-2 (disjoint surfaces; Risk: item 4 concurrency on caps/joins, item 2 invite codes) | opus #high | done (28/28 ×5) | 48cca0e |
| M4-2 | S2 + S3 (policy page, footer/sign-in links, JSON export) | delegated, parallel with M4-1 (owns i18n and web views this round; Risk: item 2, export must be own data only) | sonnet #high | done (26 new tests) | eb08eb9 |
| M4-3 | S1 UI (create, invite link, join, league ranking, leave/kick/rename) | delegated after M4-1 and M4-2 | fable #medium | in progress | |
| M4-4 | S1–S3 | `gentle-ai-verify` (items 2 and 4) | opus #high | pending | |
| M4-5 | S4 | inline (parent) | — | done (checklist in docs/roadmap.md M4) | see L2 |
| M4-6 | S5 | blocked by Leaguepedia data | — | blocked | |

## Log

- L4 (2026-12-05, user, question tool): production Neon database region "Europa (UE)" → the policy states that hosting (Render, Frankfurt) and the database (Neon) are in the EU; passed to the M4-3 writer (it owns `privacy.eta` and the catalogs this round).
- L3: M4-1 done (48cca0e): migration 009 (`leagues`, `league_members` referencing `competition_members` with cascades; owner = lowest `join_order` identity, not `joined_at`, because equal timestamps would hand ownership to a smaller user id; after-delete trigger deletes empty leagues for leave, removal and account-deletion cascades alike, so `src/accounts` needed no change); `src/leagues` services with typed reasons; caps under row locks in the cascade's order (removing either lock made the concurrency tests fail); codes 16 base64url chars from `crypto.randomBytes`; non-members get the same `NOT_FOUND` as a missing league; only the owner sees the code. M4-2 done (eb08eb9): `GET /privacy` (en/es, footer + sign-in panel), `GET /account/export.json` (own data only, attachment, no-store, 5/h limit), `PRIVACY_CONTACT_EMAIL` (README). Parent changes: an invalid `PRIVACY_CONTACT_EMAIL` is now ignored with a startup warning instead of failing startup (a contact typo must not take the site down; RED 2 → GREEN 16/16); `league_members` added to the account-deletion privacy guard. Policy facts left out on purpose: Neon's region and international transfers (unknown from the code); the policy discloses that request logs include the IP address (`requestLogFields`). Suite 762/762. M4-3 launched (fable #medium): league UI + leagues in the export and the policy.
- L2: M4-1 (opus #high) and M4-2 (sonnet #high) launched in parallel with disjoint surfaces (M4-1: migration 009, `src/leagues`, `test/leagues`; M4-2: `src/web`, CSS, `test/web`, README). Parent wrote the public-launch checklist (S4) in docs/roadmap.md M4. Engram mirror pending (Engram degraded in this session).
- L1 (2026-12-05, user): "sigue" → parent asked the open roadmap decisions. Hosting: "Plan de pago más chico (Recommended)". M4: "Confirmar M4 tal cual (Recommended)". Privacy contact: "Correo del proyecto (Recommended)" (the user will send the address). League rules L1–L8: "Aceptar todo como está (Recommended)". Existing: account deletion (NFR-PRIV-3) and the invite gate (`ALPHA_INVITE_CODE`); missing: privacy policy page, data export, leagues.
