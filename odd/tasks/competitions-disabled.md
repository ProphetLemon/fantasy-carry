# Show LES and LGC Rising, disabled, with the reason

Objective: the LES and LGC Rising are listed on the competitions page but disabled, each saying why; the LEC stays
active (test mode). Branch `feat/competitions-disabled` (from `main` 8ffee1d). Delivery: ask-on-risk.
Test runner: `node --test` (`npm test`, `npm run typecheck`).

## Specs

- S1 (user, 2026-12-11, verbatim): "haz que aparezca la LES pero deshabilitado porque no hay equipos y jugadores
  completamente confirmados, lo mismo con lcg rising. la lec lo tenemos a modo de prueba".
- S2 The LES and LGC Rising appear in the competitions list like the LEC, but disabled: no join action (nothing that
  posts `/competitions/:slug/join`), no open action, and their `/c/:slug/*` routes answer 404. The card says why:
  the LES "no teams and players fully confirmed yet", LGC Rising "waiting for its new season".
- S3 The LEC is untouched and remains joinable and playable (the alpha's test competition).
- S4 The state is an explicit column on `competitions` (`disabled_reason text` with values `rosters` and `season`,
  null = active), replacing the hidden `blocked_at` from migration 011 (which is dropped here: nothing is hidden any
  more). Migration 012 also unblocks both rows before dropping the column.
- S5 Ingestion is not refused for a disabled competition: LGC Rising must be ingested when Leaguepedia publishes its
  2027 season. The scheduled Ingest workflow keeps running the LEC and LGC. The LES has no 2027 season to ingest.
- S6 UI copy in English and Spanish; the disabled card is visually muted and labelled (a tag with the reason), with no
  join button; nothing else on the page changes.
- S7 Tests: the competitions page lists all three; LES and LGC rows are disabled with their reason and no join form;
  their join and routes answer 404; the LEC join and lineup still work; the ingest of an LGC season is not refused
  (use a fake client); the schema has `disabled_reason`, no `blocked_at`, `les`=rosters, `lgc`=season, `lec`=null.
- S8 English artifacts.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S2-S8 | delegated (context backstop) | done | RED 7 new tests; `npm test` 1286 pass |
| T2 | S1-S8 | parent review + tests | done | migration, page, CSRF helper and 404s reviewed; 1286 pass, typecheck clean |

Risk: item 3 (competition contract consumed by routes and the ingest).

## Log

- L1 (2026-12-11, user, verbatim): "haz que aparezca la LES pero deshabilitado porque no hay equipos y jugadores
  completamente confirmados, lo mismo con lcg rising. la lec lo tenemos a modo de prueba".
- L2 (2026-12-11): replaces the previous hidden block (migration 011, `blocked_at`); the LES memberships were already
  deleted then and stay deleted. The LES keeps its historical data.
- L3 (2026-12-11): Engram mirror pending: `mem_current_project` is ambiguous (`fantasy-carry` / `lol-fantasy`).
- L4 (2026-12-11, T1): derived test files needed updating because the shared CSRF helper read a join form that no
  longer exists once the LEC is joined and both other competitions are disabled; it now falls back to `/account`.
  Two verify probes use a new `orbit` fixture as the second active competition. The parent removed an empty Eta block
  in the card action. Suite 1286 pass (one old blocked test fewer), typecheck clean.
