# AAA visual quality, benchmarked blind against LVP SuperFantasy

Objective: raise every screen to an AAA look (materials, textures, lighting, depth, motion with physics) and prove it with blind, side-by-side reviews against LVP SuperFantasy, looping per element until a fresh, demanding reviewer prefers ours and is impressed.
Branch: `feat/aaa-visual` (from `feat/m4-public-beta`) · Delivery: `ask-on-risk` · Runner: `node --test` (`npm test`) + the visual harness (`npm run visual:capture`).

## Specs

- **S1 — User objective (verbatim, 2026-12-06).** "El juego tiene que estar al nivel del juego de fantasy de la lvp pero actualizado a los tiempos y tecnologias actuales, debe ser absolutamente perfecto. Visualmente impresionante con cada detalle al más puro estilo AAA desde las texturas hasta la física y todo lo que se te ocurra. Distribuye subagentes y asigna a cada uno el trabajo individualmente para que el juego sea absolutamente perfecto. Recorre cada elemento en loop y asigna a un subagente diferente a una revision visual para asegurar que tenga un aspecto AAA. Este subagente debe ser muy exigente y si no tiene un aspecto AAA debe continuar. No pares hasta que cada subagente esté completamente impresionado con la calidad al compararlo con fantasy de lvp. Debe compararlos a ciegas, uno al lado del otro, y decidir cual se ve mejor. Si puedes haz esto y recorre en loop hasta que sea absolutamente perfecto."
- **S2 — Non-negotiable constraints (AGENTS.md, game-design §1 and §12, ADRs).** SuperFantasy is a quality bar only: never copy its name, branding, card art, card layouts or texts (§12). No Riot or team logos, no player photos; card art only from Data Dragon (ADR 0010; any larger Data Dragon art needs an ADR amending 0010 and NFR-PERF-3). Direction A (ADR 0011) evolves, it is not replaced. CSP unchanged (no inline styles/scripts; self-hosted assets only). NFR-PERF-3 (first visit ≤ 200 KB compressed excluding card art; JS ≤ 40 KB gzip). Accessibility: tiers distinguishable without color, keyboard, focus, `prefers-reduced-motion` gets a static equivalent, `forced-colors`. Works without JS. en/es. Existing tests stay green. Nothing suggests buying.
- **S3 — Elements under review and their SuperFantasy references** (references are press screenshots kept outside the repo in `~/lol-fantasy-aaa/lvp-ref/`, never committed or published): E1 player/coach card at every tier (ref-07, ref-03, ref-01); E2 lineup board with cost meter and lock (ref-01, ref-03); E3 item cards and inventory (ref-09); E4 pack opening and reveal, including motion (no direct reference: judged against the SuperFantasy card/item art quality); E5 collection page (ref-07); E6 ranking and private leagues (ref-02, ref-10); E7 landing and competitions; E8 results / week history.
- **S4 — Blind side-by-side review protocol.** For each element and round, the parent builds one composite image with two panels labelled only "A" and "B" (random assignment recorded outside the reviewer's materials), each cropped to the comparable element at a similar scale; branding is cropped out where possible. A **new reviewer subagent per round** (never the writer, never a previous reviewer) receives only the composite(s) and the rubric, judges blind, and returns: which panel looks better overall; a 1–10 AAA score per panel on materials/texture, lighting/depth, typography, composition/hierarchy, motion/physics (from frame sequences for animated elements), detail/polish and consistency; "impressed: yes/no"; and a ranked list of concrete defects. **Pass** = prefers our panel AND our overall score ≥ 9 AND impressed = yes. Otherwise the defects go to the writer and the loop continues with a fresh reviewer.
- **S5 — Motion and physics.** Animated elements (card tilt/foil under the pointer, pack tear and card flips, rare-card effects) are captured as frame sequences/contact sheets for the reviewer; spring-based motion, not linear tweens; reduced motion shows the final state without movement.
- **S6 — Reproducible capture.** A committed dev harness (`npm run visual:capture -- --out <dir>`) seeds an isolated test schema with rich deterministic data (all tiers, items, packs, leagues, results), runs the app in-process and captures every element at 390 and 1400 px plus motion frames, using the local Chromium through CDP (no new dependencies).

## Tasks

| ID | Specs | Route | Model | Status | Commit |
|---|---|---|---|---|---|
| V0 | S3 references | inline (parent) | — | done (L1) | |
| V1 | S6 capture harness | delegated (tooling unit) | sonnet #high | pending | |
| V2 | S1–S5 E1 card (foundation: tokens, textures, foil, tilt physics; splits CSS per element so later writers can work in parallel) | delegated writer + fresh blind reviewer per round | fable #high / reviewers opus #high | round 2 under blind review (r0 lost 3 vs 4; r1 WON 6 vs 3, not impressed) | 49bedb9 (r1), a4fbdc9 (r2) |
| P1 | ADR 0013 player portraits: Leaguepedia thumbnails at build, kill switch, withhold list, credit, champion-art fallback | delegated | sonnet #high | done (961/961; 65/70 rostered players with a portrait) | see L7 |
| V3 | E0 (menus and global UI shell, added L15), E2–E8 | delegated writers in parallel, each in its own worktree (`aaa/e*`), + fresh blind reviewer per element and round | fable #high / opus #high | E2 and E3 round 1 in progress (worktrees aaa-e2, aaa-e3); E5, E6 queued (usage limit); E4, E7, E8 later | |
| V4 | S2 | non-regression: tests, CSP, budgets, a11y, `gentle-ai-verify` | — | pending | |

## Log

- L31 (2026-12-08, user: "sí", to loading CSS per page; branch `perf/css-per-page`): follow-up 3 of L30 is done.
  - **What changed.** `src/web/styles.ts` maps each page template to the element sheets it draws with. The layout links `tokens` and `base` plus those sheets, in the same cascade order. An unlisted template (privacy, error, auth error, account deleted) links every sheet.
  - **CSS gzip per page** (it was ~99 KB everywhere): landing ~43 KB, lineup ~51 KB, ranking and leagues ~31 KB.
  - **Tests.**
    - RED first: the landing, the lineup and the 404 linked every sheet.
    - The page-weight test now counts what each page links.
    - Full suite 1192/1192, typecheck clean.
  - **Differential check.** Full captures before (`~/lol-fantasy-aaa/shots/CSSPP-before`, at 9f694c8) and after are pixel-identical for all 290 images. The only difference found, the 404 at 390 px (it needs `card.css` for `.empty-slot`), was fixed and re-captured identical. E1 `tilt-*` time out in both runs, unrelated.
- L30 (2026-12-08, user: "paremos ya de dar tantas vueltas. con lo que tenemos sirve para una alfa"; then chose "Verificar y avanzar main"):
  - **Verification.** An independent final verification (`gentle-ai-verify`, opus) returned **PASS WITH FOLLOW-UPS, no blockers**.
    - Security: `private, no-store` on all 12 signed-in pages probed, CSP unchanged, `POST /leagues/join` protected, the `magick` call through `execFile`.
    - Delivery: every asset pipeline falls back and never fails the build.
    - Contracts: en/es have 543 keys each; the 6 new env vars are in the README.
    - Rules: none broken. Budgets: landing 172,004 B, lineup 183,797 B (limit 200,000).
    - Tests: 1190/1190, typecheck clean.
  - **`main` fast-forwarded locally** to this branch for the closed alpha. The push is the maintainer's.
  - **Follow-ups:**
    1. Confirm in the Render build log that portraits and team and competition logos were downloaded (lines such as "Player portraits ready: N of M"). The fallbacks hide a failure.
    2. Add the six new env vars (and `PRIVACY_CONTACT_EMAIL`) to `.env.example`; agents cannot edit `.env*` files.
    3. CSS is ~98 KB gzip on every page and budget headroom is 16–28 KB: load stylesheets per page.
    4. The portrait and team-logo credits show even with their switches off.
    5. Leaguepedia requests have no explicit timeout at build time.
  - The verifier's probe test is kept at `~/lol-fantasy-aaa/verify/release-verify.test.ts`, a candidate regression test.
  - E2 r10, E3 r11 and E5 r9 were stopped mid-round. Their uncommitted edits stay in their worktrees and are not integrated.
- L29 (2026-12-08, user: "/goal clear"): the AAA loop is stopped; no new rounds or reviews are launched.
  - **State.** `feat/aaa-visual` a41292e (+ docs 1544447): 1190/1190 tests, typecheck clean, unpushed.
  - **Merged since L28:** E8 r6, E1 r17. **Not merged:** E4 r4 (`aaa/e4`; r5 would start from r3).
  - **Latest vs SuperFantasy:** E0 6–3, E1 7–2, E2 7–3, E3 6–4, E4 7–3, E5 6–2, E6 7–2, E7 6–3, E8 7–2. Nobody impressed.
  - **Designers still running at the stop:**
    - E2 r10: `ses_db1cc277bffeidJLcEeKoo54IS`, worktree `aaa-e2`.
    - E3 r11: `ses_db1cbeed7ffesVZ0r6XsWdSPqY`, worktree `aaa-e3`.
    - E5 r9: `ses_daab9df4affemVMfQVXpW4v3Qh`, worktree `aaa-e5`.
    - Their edits stay uncommitted in those worktrees until someone decides to review or drop them.
- L28 (2026-12-08 night, parent):
  - **Merged:** E0 r10, E3 r10, E6 r9, E7 r5.
  - **Not merged:** E1 r16, which lost slightly to r15. E1 r17 runs on the new branch `aaa/e1-r17`, cut from r15, and ports r16's `--card-portrait-scale` switch and coach frame.
  - **`feat/aaa-visual` 9df683f:** 1187/1187 tests, typecheck clean.
  - **Running:**
    - E1 r17: `ses_db2d6b09dffeggVdhlN0LthDq8`.
    - E8 r6: fresh session `ses_da9a801abffe0p9y7bBcqJYuLU`.
    - E4 r4: fresh session `ses_da9a068caffeWNx7x37MgrhONa`.
  - **Queue:**
    - E2 r10, after E1 r17 for the portrait-scale switch;
    - E0 r11, E3 r11, E5 r9, E6 r10, E7 r6.
- L27 (2026-12-08 evening, parent):
  - **Merged into `feat/aaa-visual`:** E1 r14 and r15, E5 r8, E2 r9. Head d43bc0d: 1181/1181 tests, typecheck clean.
  - **Not merged:** E0 r8 and r9, each lost the head-to-head to the shipped r7 by a slight margin. E0 r10 runs on the new branch `aaa/e0-r10`, cut from `feat/aaa-visual`; r8 and r9 stay on `aaa/e0`.
  - **Principles revised:**
    - the E2 meter is one bevelled fill with one empty end socket, not per-point ticks;
    - the E2 saved state is a compact confirmed chip, and the filled button appears only for a pending action;
    - E0 keeps one utility tray and one new-pack signal (the count badge).
  - **Portrait manifest.** The git-ignored `public/players/manifest.json` now carries each head's centre (`cx`, card r15); it was copied into the main tree, `aaa-base` and `aaa-e7`. Re-run `npm run assets:portraits` on the build machine.
  - **Latest vs SuperFantasy:** E0 6–3, E1 7–2, E2 7–3, E3 7–5, E4 7–3, E5 6–2, E6 7–2, E7 6–4, E8 7–2. Nobody impressed.
  - **Running:** E3 r10 (`ses_db1cbeed7ffesVZ0r6XsWdSPqY`), E0 r10 (`ses_daab9ae0effe8rBiOPs3y44uh2`), E7 r5 (`ses_daea5ab55ffex0Eqw6PGondj4Q`).
  - **Queue:** E1 r16, E2 r10, E4 r4, E5 r9, E6 r9, E8 r6.
  - **Follow-ups:**
    - a card page switch for the portrait scale, replacing the `board.css` `scale: 1.27` override;
    - a coach frame family;
    - cropping the LEC logo is the maintainer's decision.
- L26 (2026-12-08 ~16:00, parent; resumed after the restart):
  - **E7 r4 merged** (`round-4-E7.md`). **E0 r7 merged**: 6–3, head-to-head r7 6 vs r6 4 (`round-7-E0.md`). The whole uncropped LEC file is shown, and the maintainer alone can authorise cropping it.
  - `feat/aaa-visual` a4ef099: 1171/1171 tests, typecheck clean. New base captures: `~/lol-fantasy-aaa/shots/BASE-a4ef099/{E0,E1,E5}`.
  - **Running:**
    - E1 r14: opus, `ses_db2d6b09dffeggVdhlN0LthDq8`.
    - E5 r8: sonnet, `ses_daab9df4affemVMfQVXpW4v3Qh`.
    - E0 r8: sonnet, `ses_daab9ae0effe8rBiOPs3y44uh2`.
  - **Queue:** E2 r9, E3 r10, E4 r4, E6 r9, E7 r5, E8 r6.
- L25 (2026-12-08, parent; user paused to restart the machine: "puedes parar? tengo que reiniciar"):
  - **Done since L24.**
    - E5 r7 was not merged: the head-to-head preferred r6 (`round-7-E5.md`). New principle: the tier mark stays on the card face.
    - E1 r13 merged into `feat/aaa-visual` 53314fe: 6–2, head-to-head r13 beat r12 (slight); its tier backdrops regressed (`round-13-E1.md`). 1164/1164 tests, typecheck clean.
    - New base captures: `~/lol-fantasy-aaa/shots/BASE-53314fe/{E1,E5}`.
  - **E7 r4.** Committed `aaa/e7` 7c7d811, NOT merged yet. vs SuperFantasy: **6–4** (composition 7, rarity 7). Head-to-head: **r4 7 vs r3 6, slight → merge it.** `round-4-E7.md` is still to write. Shared defects: the CLOSED ALPHA tag stapled onto the button's corner; the stage ellipse flat, cut by the frame, no contact shadows or reflections; the arena backdrop faint and muddy; the light wedge from the button down to the card; the subline face; the brand mark small; the outer cards skewed and sitting low.
  - **E0 r7.** Uncommitted in `aaa-e0` (7 files). The designer had CSS-cropped the LEC lockup and set our own "LEC" beside it. The parent asked it (session `ses_daab9ae0effe8rBiOPs3y44uh2`) to show the full uncropped logo instead (ADR 0015 covers the files as published; no symbol-only LEC file exists on Leaguepedia), keeping the shipped monochrome rendering at ≥ 28 px. That follow-up may have been interrupted: check the diff for any crop before committing, then capture and review (the review image is the top 2800×360 of `packs-top-casual@1400`; base `BASE-89a32c0/E0`).
  - **On resume.** Restart the DB container. Write `round-4-E7.md` and merge `aaa/e7`. Finish E0 r7. Then launch E1 r14 (brief in `round-13-E1.md`, compare against `BASE-53314fe`) and E5 r8 (brief in `round-7-E5.md`; `aaa-e5` is at 3694ca1 with r7 + main). Queue: E2 r9, E3 r10, E4 r4, E6 r9, E8 r6.
- L24 (2026-12-08 ~12:00, parent):
  - **Head-to-head gate.** Every new round is also judged blind against the version on `feat/aaa-visual`, with the baseline re-captured under the same shell in the clean `aaa-base` worktree (`~/lol-fantasy-aaa/shots/BASE-<sha>/`), and only the winner merges.
    - Merged: E8 r5, E7 r3, E2 r8, E1 r12, E3 r9, E6 r8.
    - Not merged: E2 r7 and E6 r7; the head-to-head preferred the shipped round.
  - **Latest vs SuperFantasy.** E0 6–4, E1 7–2, E2 6–3, E3 7–5, E4 7–3, E5 6–3, E6 7–2, E7 6–4, E8 7–2. Nobody impressed.
  - **Principle withdrawn.** "Rarity colours belong to cards only" (round-7-E6): two reviewers contradicted the one that set it.
  - **Integration.** `feat/aaa-visual` 89a32c0: 1159/1159 tests, typecheck clean. The E1 card now has its own worktree `aaa-e1` (branch `aaa/e1`); the main tree is integration-only.
  - **Running designers (sessions to resume):**
    - E1 r13: opus, `ses_db2d6b09dffeggVdhlN0LthDq8`.
    - E5 r7: sonnet, `ses_daab9df4affemVMfQVXpW4v3Qh`.
    - E0 r7: sonnet, `ses_daab9ae0effe8rBiOPs3y44uh2`.
  - **Other sessions.** E2 `ses_db1cc277bffeidJLcEeKoo54IS`; E3 `ses_db1cbeed7ffesVZ0r6XsWdSPqY`; E6 `ses_db003eaf2ffephHZJAxdixad7i`; E7 `ses_daea5ab55ffex0Eqw6PGondj4Q`.
  - **Queue:** E2 r9, E3 r10, E4 r4, E6 r9, E7 r4, E8 r6.
  - **E0 review image.** The top 2800×360 of `E0/packs-top-casual@1400` (`--ours-crop 2800x360+0+0`).
- L23 (2026-12-08, parent):
  - **Blind results.** E0 r3 **6–4** (`round-3-E0.md`); the competition logo's light plate is now a defect flagged by two reviewers in a row. E6 r6 (eacb178) is under blind review.
  - **Performance follow-up (V4).** The layout links every element's stylesheet on every page, now about 83 KB gzip of CSS in total. The NFR-PERF-3 test still passes, but the CSS grows every round; consider per-page stylesheets.
  - **Pack counts.** The PACKS badge counts unopened packs plus the ready daily card, while the wallet counts packs only. Both are correct but read as a mismatch side by side; E0 r4 gives the daily card its own mark.
- L22 (2026-12-08, parent):
  - **Round 2 blind results.** No reviewer was impressed.
    - E8 results **7–2** (`round-2-E8.md`).
    - E7 landing **7–4** (`round-2-E7.md`).
    - E4 packs **7–3**, rarity 8 (`round-2-E4.md`).

    All merged into `feat/aaa-visual` (d81a9aa). Six elements now score 7 and all nine win blind.
  - **Fixes during the rounds.**
    - E7 removed a global `--gold-plate` leak from `pages.css`.
    - E4 renamed its stage to `.unbox` after the lineup's `.stage` rules painted over it.
  - **Fable limit.** The account's weekly Fable limit was hit and resets 2026-12-13 20:00. To keep the loop running, writers resume on `opus#high` (reviewers already use it). E3 r8 resumed on opus from its partial edits. E1 r11 and E0 r3, still on fable, will move to opus if they stop.
- L21 (2026-12-08 02:30, parent):
  - **E0 round 2 (adfdc72), blind: 6–3, clear, not impressed** (`round-2-E0.md`). The ADR 0015 logo is wired. Three older tests were narrowed to their intent rather than switching logos off: the league and ranking pages forbid avatars but allow the competition logo, and the weight test counts `/competitions/` as card art.
  - **Synthesis.** The reviewer asked for the LEC logo on "a dark recessed well", but the logo is dark navy, so it gets a recessed light plate. The reviewer also asked for a "+" on the pack counter; it is refused because packs are never bought.
  - **Integration.** `aaa/e0` merged into `feat/aaa-visual` (ed19c1e): 1103/1103, typecheck clean.
  - **Usage limit.** The 5-hour limit stopped E4 r2, E7 r2 and E8 r2 at ~01:30. They resumed at 02:30: E4 and E7 from partial edits on 9dfd188, E8 from a clean fast-forward to ed19c1e.
- L20 (2026-12-08 00:54–01:20, parent): OpenCode restarted with context-mode (`ctx_doctor`: every check PASS, D1 WARN for the 2.2.8 update). The DB container was restarted.
  - **Round 1 blind results.** All three former losers now win:
    - E7 landing **6–4** (`round-1-E7.md`);
    - E8 results **6–2** (`round-1-E8.md`);
    - E4 packs **6–3** (`round-1-E4.md`).

    Every element now wins blind; none impressed.
  - **Integration.** `aaa/e3`, `e2`, `e5`, `e4`, `e7` and `e8` merged into `feat/aaa-visual`. The i18n conflicts were add/add only, with no duplicate keys, so both blocks were kept and the typecheck confirms it. E4's "JS knows nothing of the reveal" regex was narrowed to the reveal's own hooks (`app.js` uses `.stage` for the lineup) in 9dfd188. Result: 1099/1099, typecheck clean.
  - **Running.** E0 r2 (grid, unified tray, ADR 0015 logo and credit wiring), E4 r2 and E7 r2 (worktrees fast-forwarded to 9dfd188).
  - **Queue.** E8 r2, E3 r8, E1 r11, E2 r7, E5 r6, E6 r6.
- L19 (2026-12-07, user): "pues cuando puedas paralo para reiniciar, pero cuando termines, para no perder nada". The user installed the context-mode plugin (`opencode plugin add context-mode`, 2.2.7). OpenCode must restart to load it.
  - **Pause plan.** No new designers or reviewers are launched. The three running writers finish first: E4 r1 (`aaa/e4`, session `ses_dadca866cffeZNPiXdRxMSU35N`), E7 r1 (`aaa/e7`, `ses_daea5ab55ffex0Eqw6PGondj4Q`) and E8 r1 (`aaa/e8`, `ses_dadc71e1affed7oXoyUyrno1Dv`). For each: verify the tests, commit in its worktree, build the blind composite, and stop.
  - **After the restart:**
    1. Run `ctx_doctor`.
    2. Launch the E4, E7 and E8 r1 blind reviews (composites under `~/lol-fantasy-aaa/blind/E{4,7,8}-r1`, keys in `.keys/`).
    3. Queue, losers first: E0 r2 (grid, unified tray, wire P3 logo and credit), E1 r11 (`round-10-E1.md` synthesis + `--card-crown`/`--card-cost` switches), E2 r7, E3 r8 (one hero numeral: the reward), E5 r6, E6 r6.
    4. Merge `feat/aaa-visual` (shell 5fa16e9) into every element branch before its next round.
  - **Done before the restart.**
    - E7 r1 committed f6a04f7 (1014/1014). The parent pinned the old `competitions.test.ts` emblem assertions to logos off: they predate ADR 0015.
    - E8 r1 committed 632407a (93/93 in the files it touched, typecheck clean).
    - E4 r1 committed on `aaa/e4` (49/49 pack tests, typecheck clean; pack contents and grants unchanged). Its item seat shows the old flat tile until E3 is merged.
    - Composites ready: `blind/E7-r1/pair-4701bc.png`, `blind/E8-r1/pair-2b4f96.png`, `blind/E4-r1/pair-e4b1ad.png`.
    - **All writers idle, nothing uncommitted: safe to restart.**
  - **Engineering follow-ups.**
    - Results GET runs two `competitionRanking` calls plus per-week scoring for the rail. Leagues have the same double call. One fix: per-week totals in `src/lineups/service.ts`.
    - Remove unused results keys and rules (`results.totalFinal/totalProvisional/slot/card/points`; `.status-badge`, `.score`, `.card-line`, `.team-badge`) once nothing else uses them.
    - The E7 landing loads the portrait and logo manifests a second time in `app.ts`.
  - **Blind results so far.**
    - Won: E0 6–4, E1 7–2, E2 7–3, E3 6–5, E5 6–3, E6 7–2.
    - Lost: E4 3–5, E7 4–6, E8 3–4.
    - No reviewer impressed.
- L18 (2026-12-07, parent):
  - **E0 round 1 blind (9c7f661): 6–4, clear, not impressed** (`round-1-E0.md`). The defects moved from "a website header" to grid, a unified right tray and craft.
  - **Independent verification of the viewer in the shared layout: PASS, no blockers.**
    - Signed-in pages end `private, no-store` or `no-store`; signed-out caching is unchanged.
    - The name is escaped (`Q"'&<x>` → `Q&quot;&#39;&amp;&lt;x&gt;`); 68/68 tests.
    - Advisory fixed inline, test-first (10fff72): `viewer` is now spread after `...data`, so no route can rename the viewer. RED observed with a test-only spoof route registered on the test's own instance; GREEN 27/27 shell tests and 1016/1016 suite. The verifier's quote/ampersand probe is pinned.
    - Accepted: the pack-wallet count in the layout is the viewer's own data, on `no-store` pages.
    - Verifier scratch: `~/lol-fantasy-aaa/e0-verify.dgHlhU`.
  - **Merge.** `aaa/e0` merged into `feat/aaa-visual` (5fa16e9): 1032/1032, typecheck clean. The shell now reaches every branch on its next merge, and E0 r2 can wire the competition-logo data (P3).
- L17 (2026-12-07 21:50, parent):
  - **Usage limit.** The 5-hour limit stopped the writers again at ~20:20; the window reset at 21:20. E0 r1 resumed from its partial edits. E7 r1 restarted (no edits yet). E4 r1 (packs; new designer, `aaa/e4`) and E8 r1 (results; new designer, `aaa/e8`) launched. Results styles stay in `ranking.css` as one appended, scoped section, because E6 is idle.
  - **E0 out-of-surface request.** E0 asked to put the signed-in viewer in the layout through `reply.page` in `src/web/app.ts`. The parent checked that `getUser()` is a per-request WeakMap lookup and that HTML pages have no global cache-control, then approved it with a condition: `private, no-store` on pages with a viewer, without weakening a route's own header; the name escaped; tests for both. Risk: item 2 (identity in a shared layout and caching), so an independent verifier follows.
  - **Blind results.** E2 r6 **7–3**, the first 7 for the lineup (`round-6-E2.md`). E3 r7 **6–5** (`round-7-E3.md`).
  - **Recurring-defects rule.** Reviewers contradict each other between rounds, so designers act on defects that recur across reviewers and settle one-off contradictions with a stated design principle.
- L16 (2026-12-07, parent): The elements nobody had designed got their first blind rounds and **all three lost**: E7 landing **4–6** (ref-04), E8 results **3–4** (ref-10), E4 packs/reveal **3–5** (ref-05, approximate: the references have no pack opening). Verdicts: `round-0-E7.md`, `round-0-E8.md`, `round-0-E4.md`. Priority changes from polishing winners to fixing these three. E7, E4 and E8 each get a designer in its own worktree ahead of E1 r11, E5 r6 and E6 r6. Rationale: the card has sat at 6–7 for seven rounds with oscillating asks (`round-10-E1.md`), while the goal needs every element to impress. Also on 2026-12-07: user: "logos de riot no, pero los de LEC y LES, sí. acepto los riesgos" → verified that the LEC logo is a Riot mark and LES belongs to Lastlap/Cabal → choice "LEC y LES" → ADR 0015 (cc3a8c0) and the P3 pipeline (c0a8c94, merged 03d87c4).
- L15 (2026-12-07, user): "No pones como elemento a valorar los menus/UI?" Verified: the elements were E1 (card), E2 (lineup), E3 (items), E4 (packs), E5 (collection), E6 (leagues), E7 (landing/competitions) and E8 (results). The shell and the shared UI had only been judged incidentally inside other composites. Added **E0 — menus and global UI shell** (header and nav, phone bottom bar, buttons, tabs and segmented controls, footer, dialogs, toasts, empty and error states). E0 round 0 blind, top strip vs ref-01: **ours 6 vs 4, clear, not impressed** (`round-0-E0.md`). The shell's owner moves from the E6 designer to an E0 designer once E6 r5 finishes, so that only one writer touches `base.css`/`layout.eta`. E1 r9 (eb3957b, tier silhouettes): **6–3, rarity 8, not impressed** (`round-9-E1.md`). Merges now accumulate textures, so the card test's 16 KB texture ceiling applies to the card's own textures, and all textures together are capped at 40 KB raw (aa220f3). NFR-PERF-3 stays enforced in `visual-a.test.ts`.
- L14 (2026-12-07, parent): Blind results: E1 r7 **7–2** (rarity 8), E2 r3 **6–4**, E5 r3 **6–2**, E3 r4 **6–5** (rarity 7; the faceted SVG emblems render, but platinum reads as white at composite scale), E6 r4 **6–2**. E6 r4 was the first round with the global shell, and that reviewer reported no header defect. No reviewer was impressed. E6 r4 added `POST /leagues/join` (Risk: item 2). The independent `gentle-ai-verify` found **no blockers**: CSRF and `requireUser` hold, the redirect is always same-origin `INVITE_PATH + code` against the anchored `INVITE_CODE`, there is no DB work and no oracle, and leagues + probes ran 45/45. Its probes (open-redirect, `%2F`, CRLF, duplicate fields, empty, anonymous with a valid token) become regression tests in E6 r5, together with correcting the "never in a logged URL" comment. At ~12:20 the account's 5-hour limit stopped E1 r8, E2 r4 and E3 r5 mid-round. The machine then rebooted at 14:46, wiping `/tmp` and stopping the DB container (restarted). All three resumed at 16:30 from their partial edits. Next: when E1 r8 finishes, merge `aaa/e6` (global shell) into `feat/aaa-visual`, then into `aaa/e2` and `aaa/e5`, whose designers delete their page-scoped header rules (E5 r4).
- L13 (2026-12-07, parent): E5 r2 **6–3** and E6 r3 **6–2**; neither reviewer was impressed. Both reviewers name the same top defect, the "website" header and nav. E2 (`board.css`), E5 (`collection.css`) and E6 (`ranking.css`) each styled it only for their own page. Decision: one global game shell in `base.css` + `layout.eta`, owned by the E6 designer from round 4. Once it lands, E2 and E5 remove their page-scoped header rules. E1 is a 6–2 win in r6 and is running r7. E2 r3 (8fd85af) is under blind review. E3 r4 (SVG only, L12) is running.
- L12 (2026-12-07, user, asked whether to generate the 14 item emblems with the image tool after three blind rounds named them the main defect): "Seguir con SVG". E3 emblems stay hand-built SVG, with no generated or raster art. Blind results: E1 r5 **7–3** and r6 **6–2** (`round-5-E1.md`, `round-6-E1.md`); E3 r2 **6–5** and r3 **6–5, clear** (`round-2-E3.md`, `round-3-E3.md`); E6 r2 **6–2** (`round-2-E6.md`). No reviewer was impressed. P2 (team logos plus the real-roster fixture) was committed in a67654d.
- L11 (2026-12-07, user, on an E2 capture): "en esa foto hay fotos mal. la foto del support es la de crazy que es ADC por ejemplo. para los equipos saca los logos". (a) Cause: the harness fixture maps its fictional players to real portraits by index, ignoring role (production maps by canonical page). Fix: fixture built from the local dev database's latest complete LEC roster (real names, roles, teams, pages), read-only. (b) Team logos: parent checked that Leaguepedia logo files declare no licence and that logos are club trademarks; user chose "Usar los logos, asumo el riesgo" → ADR 0014 + AGENTS.md, game-design §1, NFR-LEGAL-4. E5 round 1 blind: **ours 6 vs SuperFantasy 3, clear, not impressed**. E2 round 2 blind: **ours 6 vs 4, clear, not impressed** (`round-2-E2.md`).
- L10: Round results so far (fresh opus #high reviewer every time, blind, keys in `~/lol-fantasy-aaa/.keys/`): **E1** r0 3–4 lost → r1 6–3 → r2 6–2 (rarity 8) → r3 under review (`00e509e`: ImageMagick material maps, enamel in metal bezels, rarity ladder by ornament, carved sockets, `E1/tier-ladder` one-background capture); **E2** r0 3–5 lost → r1 **6–4 won, clear** (`aaa/e2` 1f4405e; round 2 running on top of the merged round-3 card and portraits); **E3** r0 2–6 lost → r1 **6–5 won, slight** (`aaa/e3` 422dbaf; round 2 running: sculpted emblems, dark gold field, frame-built badges and status). Verdicts in `docs/design/aaa-reviews/round-*`. Page-weight test changed to enforce exactly NFR-PERF-3 (compressed transfer ≤ 200 KB; portraits count as card art) after the uncompressed extra check blocked the merged designs (5d17c31). E5 and E6 designers running in their worktrees.
- L9 (2026-12-07 11:04): all four designers (V2 E1 round 3, E2, E3, E5) stopped at the account's 5-hour usage limit (reset 07:10); their uncommitted edits survived (E1 r3: `card.css`, `elements.ts`, textures `brushed/cast/enamel.webp`, `corner.svg`, `crest.svg`; E2: 14 files; E3: 12 files incl. `test/web/item-aaa.test.ts`; E5: only textures). Round 2 of E1 had been judged blind: **ours 6 vs SuperFantasy 2, overwhelming, not impressed** (`docs/design/aaa-reviews/round-2-E1.md`). Resumed V2, E3 and E2 in their sessions; E5 waits so three designers, not four, share the window.
- L8: V2 round 2 committed (a4fbdc9): portrait-first card — portraits as cut-outs hung from the top of the window (no clipped heads) on our own ground with a tier-hue backlight; per-tier frame structures (cast iron, jade enamel between steel rims, sapphire glass, faceted amethyst, polished gold with banded reflection, groove and filigree; m1–m5 metal gradients in the sprite); no art tint (foil as a narrow band); struck lettering on one brushed-steel plate at a fixed baseline; studded 2 px rules; milled socket track; role chip; faceted gem; top-left key light. 961/961; CSS 20.9 KB, JS 21.9 KB gzip; first visit `/` 72.6 KB, lineup 74.8 KB. Round 2 blind review launched (composite `~/lol-fantasy-aaa/blind/E1-r2/pair-4b0512.png`). E5 and E6 worktrees fast-forwarded to a4fbdc9 (untouched; `git reset --hard` was refused by the permission layer, `merge --ff-only` used instead) with portraits copied; E5 designer launched (sonnet #high).
- L7: P1 done (sonnet #high): source `PlayerImages` (headshot of the latest tournament, by canonical page; `Players.Image` is empty for many players), thumbnails via the client's new batched `imageThumbnails` (403 challenges retried), downloaded at build by `assets:portraits`, chained into `assets:champions` (Render build unchanged; never fails the build), content-hashed `/players/<hash>.<ext>` cached immutable, `PLAYER_PORTRAITS`/`PORTRAIT_WITHHOLD`, footer credit + privacy removal sentence (en/es), harness fixture mapped to portraits. Real run: 65/70 rostered players with a portrait (5 fall back to champion art), 1.5 MB. Honest gap: RED was not observed before GREEN (tests written with the code; kill-switch/withhold tests assert 0 portraits, so not vacuous). Captures show portraits; some heads clipped at the top (fix belongs to the card designer).
- L6 (2026-12-07, user, mid-loop): "Haz una cosa, usa los retratos de los jugadores de leaguepedia para las cartas". Parent verified `{{Copyright fairuse}}` on three current Caps portraits and presented licence, image-rights, jersey-logo and Riot-review risks; user chose (question tool) "Usarlas igual, asumo el riesgo". ADR 0013 (Accepted) + AGENTS.md, game-design §4, NFR-PERF-3, NFR-LEGAL-4 updated. Task P1 (portrait pipeline) before E1 round 2.
- L5: V2 round 1 committed (49bedb9): one cut-corner silhouette, per-tier materials (iron grain, jade steel brushed, sapphire gloss, amethyst facets, foiled gold with sheen every 7 s), hex cost gem, recessed riveted sockets, coach crest on guilloché, Big Shoulders Display (OFL) for card type, spring tilt k170/c15 (ζ 0.58) off under reduced motion, CSS split into 9 per-element files (`app.css` removed), ADR 0012 (loading-screen art, Proposed) + NFR-PERF-3 updated; 931/931; JS 21.9 KB gzip, first visit ~70 KB. Round 1 blind review (fresh opus #high): **ours B 6 vs SuperFantasy 3 — we win, clear; not impressed** (docs/design/aaa-reviews/round-1-E1.md). Round 2 to V2. Element writers E2/E3/E5/E6 prepared in worktrees `~/lol-fantasy-worktrees/aaa-{e2,e3,e5,e6}` (branches `aaa/e*` from 49bedb9, `npm ci` + champion art copied) so they can work in parallel without sharing files.
- L4 (2026-12-07): the machine rebooted at 02:14 and `/tmp` was wiped (baseline captures, references, rubric, briefs, blind keys, composites); the dev Postgres container was stopped (restarted). V2 (fable #high) stopped at the 5-hour usage limit with substantial uncommitted work (CSS split into tokens/base/card/board/items/packs/collection/ranking/pages, `public/js/motion.js`, textures `brushed`/`filigree`/`grain`/`guilloche.svg`, OFL font Big Shoulders Display, new `card.eta`, `fetch-champion-assets.ts` changes, `test/web/card-aaa.test.ts`). Durable layout from now on: rubric and round verdicts with our-side briefs in `docs/design/aaa-reviews/` (committed; round 0 rewritten there); references, captures, composites and keys outside the repo in `~/lol-fantasy-aaa/{lvp-ref,shots,blind,.keys}` (references re-downloaded, same numbering); composites built with the committed `npm run visual:pair`.
- L3: V1 harness committed (370d22e): `npm run visual:capture` (188 images, E1 36 / E2 29 / E3 20 / E4 34 / E5 15 / E6 22 / E7 16 / E8 16; second run byte-identical, 188/188 same sha1; fixture pinned to 2027-02-17T11:59:30Z, 10 fictional teams, every tier, 15/15 items, lineup 47/48, 20 users, two leagues) and `npm run visual:pair`. Round 0 for E2, E3, E5, E6 (one fresh opus #high reviewer each, blind; composites `/tmp/opencode/aaa-blind/E*-r0/`; keys in the parent's scratchpad). Results: **E2 lineup ours 3 vs 5 (lost, clear); E3 items ours 2 vs 6 (lost, overwhelming); E5 collection ours 2 vs 5 (lost, clear); E6 leagues ours 4 vs 3 (won, slight; nobody impressed)**. Our-side defects and the reviewers' AAA directions saved as writer briefs in `/tmp/opencode/aaa-review/briefs/E{2,3,5,6}-r0.md` (reviewers never read that folder). E4, E7, E8 have no SuperFantasy counterpart screenshot: they are judged later against the SuperFantasy card/item craft (ref-07/ref-09) as the quality bar.
- L2: Round 0 (baseline) for E1, blind (opus #high reviewer, composite `/tmp/opencode/aaa-blind/E1-r0/E1-round0.png`, key in the parent's scratchpad: A = ours, B = SuperFantasy ref-07 top row). Verdict: **B better (slight)**; ours overall 3 (materials 2, lighting 1, typography 4, composition 4, polish 3, rarity 6), theirs 4; impressed: neither. Our top defects: team name wraps mid-word ("Stormcaller / s"); flat navy fills with thin strokes ("web dashboard tiles, not cards"); no shadow/rim/specular; gold divider reads as hazard tape and the gold header is a flat slab; champion art is a small square, not the lead; inconsistent frame silhouettes and heights across tiers; literal tier words and lowercase "cost 12"; clipped captions; item slots look like checkboxes; noisy purple hatch. Reviewer's AAA direction: one shared silhouette, full-bleed art, bevelled frame whose material escalates by tier (iron → steel → sapphire → amethyst → foiled gold with sheen and grain), contact shadow + rim light, cost gem, recessed sockets, rarity felt through material. V2 launched (fable #high) with this list.
- L1 (2026-12-06, user goal): S1 verbatim. Parent downloaded SuperFantasy press screenshots to `/tmp/opencode/lvp-ref/` (outside the repo; reference only): ref-01 LEC lineup (desktop), ref-02 lobbies, ref-03 LEC lineup with items and rules, ref-07 SLO card collection, ref-09 item cards with illustrated icons, ref-10 league ranking header; ref-04/05/06/08 uncatalogued. Their richness comes from player photos, team logos and LoL item illustrations, all forbidden here: our AAA must come from original materials (textures, foil, emboss), light and depth, original iconography and physical motion. Tooling found: Playwright Chromium 1217 at `~/.cache/ms-playwright/chromium-1217/chrome-linux64/chrome`, ImageMagick (`magick`), Pillow, Node 26 `WebSocket` (CDP without dependencies).
