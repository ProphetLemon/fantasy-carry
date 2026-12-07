# Fantasy Carry — Non-functional requirements

**Status: Proposed** — every requirement below is pending confirmation by the project owner.
Game rules live in [`docs/game-design.md`](../game-design.md) (cited as §N); this file never changes them. Flows that exercise these requirements: [`user-flows.md`](user-flows.md).

Requirement IDs are stable: `NFR-<AREA>-<N>`. Statements are written to be verifiable by a test, a CI check or a manual audit.
Stack assumptions follow game-design §9 (🟡 proposed): Node.js + Fastify, server-rendered pages, htmx, PostgreSQL, Render, Discord OAuth.

| Area | Prefix |
|---|---|
| Privacy / GDPR | `PRIV` |
| Accessibility | `A11Y` |
| Internationalization | `I18N` |
| Mobile-first | `MOB` |
| Performance | `PERF` |
| Availability | `AVAIL` |
| Security | `SEC` |
| Fairness / integrity | `FAIR` |
| Data correctness | `DATA` |
| Legal | `LEGAL` |

---

## Privacy / GDPR (`PRIV`)

Users are in the EU, so GDPR applies. Principle: store the least personal data that makes the game work (§9: "minimal stored Discord data").

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-PRIV-1 | OAuth requests use the minimum scopes: Discord `identify` (no `email`, no `guilds`); Google `openid profile` (no `email`). `user_identities` stores only provider, subject id, display name and avatar; game data is keyed by the internal user id (ADR 0007). | Data minimization (GDPR art. 5(1)(c)). | Proposed |
| NFR-PRIV-2 | A privacy policy page is reachable from the footer of every page and from the sign-in screen, in English and Spanish. It lists: data stored, purpose, legal basis, retention, processors (hosting, database, Discord), user rights and a contact address. | Transparency (art. 12–14). | Proposed |
| NFR-PRIV-3 | A signed-in user can delete their account from the Account page without contacting anyone. Deletion removes Discord id, username, avatar, sessions, lineups, inventory and pack history linked to the user, and removes them from rankings. Completed within 24 h; a test asserts no row references the deleted user. | Right to erasure (art. 17). | Proposed |
| NFR-PRIV-4 | A signed-in user can download all their data (profile, per-competition cards, items, packs, lineups, scores) as a machine-readable JSON file from the Account page. | Access and portability (art. 15, 20). | Proposed |
| NFR-PRIV-5 | No analytics, advertising or other tracking cookies/scripts are set or loaded by default. The only cookies are strictly necessary ones (session, CSRF) and first-party preference cookies (language, timezone). If analytics are ever added they require opt-in consent and a documented change to the policy. | ePrivacy / consent; keeps the site free of consent banners. | Proposed |
| NFR-PRIV-6 | Public pages (rankings) show only the Discord username and avatar; no Discord id, no email, no join date beyond the competition. The policy discloses that usernames appear in rankings. | Avoids unexpected exposure. | Proposed |
| NFR-PRIV-7 | Application logs contain no usernames or tokens; they use the internal user id only, and are retained ≤ 30 days. | Limits personal data in processors' systems. | Proposed |

## Accessibility (`A11Y`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-A11Y-1 | Every page conforms to WCAG 2.2 level AA. Verified by an automated audit (axe or Lighthouse) with zero violations on each screen in the screen inventory, plus a manual checklist before each release. | Legal baseline in the EU (EAA/EN 301 549) and the project's inclusion goal. | Proposed |
| NFR-A11Y-2 | Lineup building (pick, change, remove a card; equip items; save) is completable with the keyboard alone, with visible focus (≥ 3:1 contrast), logical order and no keyboard traps. No action requires drag-and-drop; every card slot uses buttons/dialogs (WCAG 2.1.1, 2.4.7, 2.5.7). | Lineup is the core loop. | Proposed |
| NFR-A11Y-3 | Pack opening is completable with the keyboard alone; revealed cards are announced to screen readers (live region) with name, tier and role. | Pack opening is the reward moment; it must not exclude users. | Proposed |
| NFR-A11Y-4 | Under `prefers-reduced-motion: reduce`, pack opening shows results immediately with no animation, and no other animation exceeds 5 s or flashes more than 3 times per second. A visible "Skip animation" control exists for everyone (WCAG 2.2.2, 2.3.1, 2.3.3). | Vestibular and photosensitivity safety. | Proposed |
| NFR-A11Y-5 | Color is never the only tier indicator. Each tier (gray, green, blue, purple, gold) shows a text label and a distinct icon shape wherever a card appears; tier colors meet 3:1 against their background and text meets 4.5:1 (WCAG 1.4.1, 1.4.3, 1.4.11). | Tiers are central (§3) and colour-blind users must distinguish them. | Proposed |
| NFR-A11Y-6 | Interactive targets are ≥ 24×24 CSS px (WCAG 2.5.8) and ≥ 44×44 px for primary actions on mobile; sticky headers/footers never fully cover a focused element (2.4.11). | Phone use (NFR-MOB-1) and WCAG 2.2 AA. | Proposed |
| NFR-A11Y-7 | Content updated by htmx (validation errors, cost meter, saved confirmation) is announced via `aria-live`, and focus moves predictably after a swap. Errors name the field and the broken rule in text (3.3.1, 4.1.3). | Partial updates are invisible to screen readers by default. | Proposed |
| NFR-A11Y-8 | Each page has `lang`, one `h1`, landmark regions, a skip link and a descriptive `title`. Sign-in uses Discord or Google OAuth only, with no cognitive-function test (3.3.8). | Baseline structure for assistive tech. | Proposed |

## Internationalization (`I18N`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-I18N-1 | English and Spanish are available at launch. The language is chosen from the stored preference, else `Accept-Language`, else English, and is switchable from the footer on every page. | Audience: EU esports fans, with LES being a Spanish league. | Proposed |
| NFR-I18N-2 | All user-facing copy (including errors, notifications, item descriptions and the privacy policy) lives in message catalogs; a CI check fails if a key exists in one language and not the other, or if templates contain literal UI strings. | Prevents untranslated screens. | Proposed |
| NFR-I18N-3 | Dates and times render in the user's timezone (stored in a first-party preference cookie, defaulting to the browser's reported zone) using locale formatting. Every lock time and deadline shows the timezone abbreviation/offset (e.g. "Sat 28 Mar, 17:00 CET"). Stored timestamps are UTC. | Lock times are the most error-prone moment for users (§2, §4). | Proposed |
| NFR-I18N-4 | Player, team and competition names are shown as published by Leaguepedia and are not translated. | Names are identifiers for fans (§8). | Proposed |

## Mobile-first (`MOB`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-MOB-1 | Core flows (sign in, join, build lineup, equip items, open packs, view results) are fully usable at 360 px viewport width, and content reflows without horizontal scrolling at 320 px (WCAG 1.4.10). | Most lineup changes happen on phones. | Proposed |
| NFR-MOB-2 | Layouts are designed at mobile width first and enhanced for larger screens. Primary actions are reachable in the lower half of the screen; text zoom to 200 % causes no loss of content. | Thumb reach and low-vision users. | Proposed |
| NFR-MOB-3 | Forms use correct input types and `autocomplete`; no hover-only interactions. | Touch devices have no hover. | Proposed |

## Performance (`PERF`)

Numbers are proposals for a Render Starter instance (§9) and should be re-measured after the first load test.

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-PERF-1 | Pages are server-rendered HTML; core flows work without client-side routing or a SPA bundle. | Simplicity, accessibility, fast first paint on phones (§9). | Proposed |
| NFR-PERF-2 | Server time (request received → last byte sent), excluding network: p95 ≤ 300 ms for page GETs and ≤ 500 ms for mutations, at 20 requests/s on a Render Starter instance. | Keeps interactions snappy on a small instance. | Proposed |
| NFR-PERF-3 | First visit to any page transfers ≤ 200 KB (compressed), of which JavaScript ≤ 40 KB (htmx + app and motion scripts), excluding card art. Card art is limited to Data Dragon champion art: the square icons (~28 KB each, ADR 0010) and, on large card faces, the loading-screen art (308 × 560 px, ~45 KB each, ADR 0012). It is served from our origin, lazy-loaded and cached for one year; a card face downloads only the image it draws. Player portraits (ADR 0013) are thumbnails at card size, also excluded from the budget and lazy-loaded. No standalone team logos, and no web fonts beyond one self-hosted variable font (Big Shoulders Display, OFL, ≤ 40 KB) used with the system stacks. Textures are self-hosted files of a few hundred bytes each. | Mobile data and slow networks; logos are also prohibited (§1). | Proposed |
| NFR-PERF-4 | Lineup edits, item equips and pack reveals use htmx partial updates (response ≤ 20 KB). Largest Contentful Paint ≤ 2.5 s on a mid-range phone over 4G. | Avoids full reloads on frequent actions. | Proposed |
| NFR-PERF-5 | Page requests never call Leaguepedia; they read our own database (AGENTS.md: runtime access only through the ingestion client). Ranking and results pages use indexed queries (no full scans) and pagination ≥ 50 rows. | Protects Leaguepedia limits (§8) and latency. | Proposed |

## Availability (`AVAIL`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-AVAIL-1 | Free-tier cold starts (§9: spin-down after 15 min idle) are acceptable only until the public beta. From public beta the web service runs on an always-on plan and the database wakes without user-visible delay > 2 s. | Cold starts at lock time cost users their week. | Proposed |
| NFR-AVAIL-2 | The weekly lineup lock is enforced by a server-side comparison of the request time against the competition's stored lock timestamp on every lineup/item mutation. It requires no background job, no online user and no client clock. A test submits a mutation one second after lock and expects rejection. | §4: "validated server-side"; must hold when nobody is online. | Proposed |
| NFR-AVAIL-3 | Availability target: ≥ 99.5 % monthly, and no planned maintenance in the 2 hours before any competition's lock. | The lock window is the peak. | Proposed |
| NFR-AVAIL-4 | Scheduled jobs (ingestion, weekly finalization, reward granting) are idempotent and can be re-run safely; a missed run is caught up by the next run. | Jobs run outside the web process (§9) and can fail. | Proposed |

## Security (`SEC`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-SEC-1 | Each OAuth flow (Discord, Google) generates a random `state` per attempt, stores it server-side or in a signed cookie, and rejects a callback whose `state` is missing, mismatched or reused. | Prevents login CSRF. | Proposed |
| NFR-SEC-2 | Session cookies are `Secure`, `HttpOnly`, `SameSite=Lax`, opaque ids with server-side session storage, rotated on login and invalidated on logout and account deletion. | Limits session theft and fixation. | Proposed |
| NFR-SEC-3 | Every state-changing request (POST/PUT/DELETE, including htmx) requires a valid CSRF token; requests without it get 403 and change nothing. | Mutations are cookie-authenticated. | Proposed |
| NFR-SEC-4 | Rate limits per IP and per user apply to sign-in, pack opening, lineup saves and account deletion/export; exceeding them returns 429 without side effects. | Abuse and brute-force protection. | Proposed |
| NFR-SEC-5 | Every game rule is validated on the server for each mutation, independent of the UI: one player per role (§4), cost cap including equipped items (§3, §4), max 2 players per real team — 3 from semifinals — with the coach excluded from the limit (§4), item slots by tier (§3), no duplicate item on one player (§5), card/item ownership, and lock time (§4). Invalid input is rejected and stored data is unchanged. | The client cannot be trusted. | Proposed |
| NFR-SEC-6 | No secrets (OAuth client secret, session key, database URL) are committed; they come from environment variables. CI runs a secret scan and `.env.example` contains placeholders only. | AGENTS.md and open-source repo (AGPL, §1). | Proposed |
| NFR-SEC-7 | Responses set a Content-Security-Policy (no inline script), `X-Content-Type-Options`, a referrer policy and HSTS; templates auto-escape user-controlled values (Discord username). | Mitigates XSS from usernames. | Proposed |

## Fairness / integrity (`FAIR`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-FAIR-1 | A lineup (and its equipped items) cannot change after the lock; the lineup evaluated for scoring is the one stored at lock time. | §4; trust in rankings. | Proposed |
| NFR-FAIR-2 | All randomness (pack contents, daily card) is generated server-side with a cryptographically secure RNG. The client animation is cosmetic and receives results already decided. | Prevents manipulation. | Proposed |
| NFR-FAIR-3 | Each pack/daily draw is recorded (user, competition, pack type, timestamp, drop-table version, result) so it can be audited. Opening is idempotent: reloading or double-submitting never re-rolls a pack. | Auditability; avoids reroll exploits. | Proposed |
| NFR-FAIR-4 | A provider identity (provider + subject id) maps to exactly one account (unique constraint); one person may hold one account per provider until identity linking exists (ADR 0007); packs, cards and items are scoped per user + competition (§2). | Prevents multi-account farming. | Proposed |
| NFR-FAIR-5 | Pack drop tables (rates by tier) are published on a public page, matching the version recorded in NFR-FAIR-3. | Transparency; fits a free, non-gambling game (§1). | Proposed |

## Data correctness (`DATA`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-DATA-1 | Points are labeled **provisional** until a fixed finalization day (🟡 §7, e.g. Tuesday), then **final**. UI labels use text and icon, not color alone, and show the last update time. | Leaguepedia is corrected after matches (§7). | Proposed |
| NFR-DATA-2 | Each ingestion run records start, end, rows written and error status. A failed or stale run (no success within a configured window) is visible to the maintainer via a failing job and a status check, without reading raw logs. | Silent ingestion failures corrupt scores. | Proposed |
| NFR-DATA-3 | Players are identified only by the canonical Leaguepedia page (`players.leaguepedia_page`), never by display name (§8, AGENTS.md). Renames and transfers do not duplicate or orphan cards, lineups or scores. | Players change nicknames and teams. | Proposed |
| NFR-DATA-4 | Item goals and scoring use only fields verified to exist (§5, §8). Missing data (e.g. incomplete scoreboards) yields "no data yet" rather than zero, until finalization. | Avoids wrongly penalizing users. | Proposed |
| NFR-DATA-5 | Data shown to users that derives from Leaguepedia is traceable to its source page/run for debugging disputes. | Supports corrections. | Proposed |

## Legal (`LEGAL`)

| ID | Requirement | Rationale | Status |
|---|---|---|---|
| NFR-LEGAL-1 | The footer of every page contains Riot's "Legal Jibber Jabber" text verbatim as in §1, and states there is no affiliation with Riot Games. | §1 (non-negotiable). | Proposed |
| NFR-LEGAL-2 | An About/Credits page, linked from the footer, credits Leaguepedia, links to the CC BY-SA license and states that published derived data is shared under the same license. | §1, §8 attribution requirement. | Proposed |
| NFR-LEGAL-3 | The app has no route, button or API that sells, buys or trades packs, cards or items between users, no payment integration and no real-money prize. A test enumerates routes and finds none. | §1 (non-negotiable). | Proposed |
| NFR-LEGAL-4 | The Riot Games mark is never used, and no other logos are used except the exceptions the maintainer accepted: team logos from Leaguepedia (ADR 0014), jersey logos inside player portraits (ADR 0013), and the LEC and LES competition logos to identify their competition only, never in our brand (ADR 0015). Otherwise we use text names and our own emblems, and no Riot trademarks, champion or monster names appear in names or domains. | §1; tier names use plain words (gray…gold). | Proposed |
| NFR-LEGAL-5 | The footer links to the source code repository (AGPL: users of a modified network service must be offered its source). | §1 (code license AGPL). | Proposed |

---

## Open items these requirements depend on

- Public beta date (NFR-AVAIL-1): defined by the roadmap, not by this file.
- Finalization day (NFR-DATA-1): 🟡 in §7, "e.g. Tuesday". Whether late corrections after finalization are applied is **not decided**.
- Registration in the Riot Developer Portal before launch (§1, ✅): tracked in the roadmap.
- Contact address and legal basis wording for the privacy policy: need the owner's input.
