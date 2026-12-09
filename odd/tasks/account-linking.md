# Account linking: one account for Discord and Google

Objective: a player who signs in with Discord or with Google reaches the same game account once the two identities
are linked. Branch `feat/account-linking` (from `main` 99cefb9). Delivery: ask-on-risk (forecast ~700 authored
lines). Test runner: `node --test` (`npm test`, `npm run typecheck`); database tests use `createTestDb()`.

## Specs

- S1 (user, 2026-12-09, verbatim): "podrías hacer que si te logueas con Google o discord, ambos te lleven a la misma
  cuenta. porque ahora mismo cuentan como cuentas distintas."
- S2 (user decision, 2026-12-09, verbatim answer to "Al vincular, si la otra identidad (Google o Discord) ya tiene
  su propia cuenta con progreso, ¿qué hago?"): "Borrar la otra cuenta (Recomendado)", described as: "Te muestro qué
  tiene la otra cuenta (cartas, ligas, alineaciones) y, si confirmás, la borro y paso esa identidad a la cuenta desde
  la que vinculaste. Conservás el progreso de esa. Simple y seguro."
- S3 Linking is explicit, from the account page: for every enabled provider that is not yet linked to the account,
  a "Link <Provider>" action (POST with the CSRF token, signed-in users only) starts the provider's sign-in. No email
  is ever requested: NFR-PRIV-1 (minimum scopes, never `email`) stays, so identities are never matched by email.
- S4 A link attempt is bound to the browser (the existing signed state cookie and single-use `oauth_states` row, PKCE)
  and to the user who started it (the state row stores that user). Its callback changes nothing unless the current
  session is still that user's; a cancelled, failed, reused or expired attempt changes nothing.
- S5 Linking an identity that has no account attaches it to the current account. From then on, signing in with
  either provider opens that account. The account page says it was linked.
- S6 Linking an identity that is already on the current account changes nothing and says so.
- S7 Assumption: an account holds at most one identity per provider. Linking a second, different identity of a
  provider the account already has is refused with a message, and nothing changes.
- S8 Linking an identity that belongs to another account (S2): a confirmation page shows what that other account has
  (display name; and counts of its competitions joined, cards, leagues, saved lineups and unopened packs) and asks for
  the same confirmation phrase as account deletion. On confirm, in one transaction, the other account is deleted
  exactly as account deletion deletes an account (all its data, identities and sessions) and the identity is attached
  to the current account. The pending confirmation is server-side, single-use, expires after 10 minutes and is bound
  to the current user; a wrong phrase, a different user, an expired or reused confirmation, or an identity that
  changed hands meanwhile changes nothing.
- S9 The invite-only gate (`ALPHA_INVITE_CODE`) does not apply to linking: linking never creates an account.
- S10 Welcome-pack fairness is unchanged: claims stay per identity hash and survive account deletion, so linking never
  grants a second welcome pack.
- S11 The account page lists the providers linked to the account.
- S12 Docs: ADR 0007 gets an amendment (linking is now in scope, how it works, S2's rule); the privacy policy keeps
  listing the same data (check it still holds). UI copy in English and Spanish. Tests go through the public HTTP
  interface with fake providers and never touch the network.
- S13 Starting a link and confirming one are rate limited like sign-in and account deletion.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S3-S13 | delegated (context backstop: the parent session is past ~150k tokens) | done | RED 22/24 then GREEN; `npm test` 1279 pass |
| T2 | S1-S13 | independent verifier (high-risk item 2: authentication) | done | S1-S13 met after one correction (B1); 37 probes kept as `test/web/account-linking-verify.test.ts` |

Risk: item 2 (authentication, account deletion).

## Log

- L1 (2026-12-09, user, verbatim): "podrías hacer que si te logueas con Google o discord, ambos te lleven a la misma
  cuenta. porque ahora mismo cuentan como cuentas distintas."
- L2 (2026-12-09): ADR 0007 put linking out of scope for the alpha; the schema already allows several identities per
  user (`user_identities`, (provider, subject) unique). Without email (NFR-PRIV-1) linking can only be explicit.
  Welcome claims are already per identity hash (src/web/pages/rewards.ts `ensureWelcome`).
- L3 (2026-12-09, user decision): "Borrar la otra cuenta (Recomendado)" (S2).
- L4 (2026-12-09): Engram mirror pending: `mem_current_project` is ambiguous (`fantasy-carry` / `lol-fantasy`).
- L5 (2026-12-09, T1 writer): 24 tests RED (22 failed: routes 404) then GREEN; `beginAttempt` shared by sign-in and
  link start; `linkIdentity` and `moveIdentityDeletingOwner` serialize on the same advisory lock as sign-in and reuse
  `deleteUser`. Two inventory guard tests (user tables, POST routes) were extended with the parent's approval, and
  their new CSRF probe caught a regression the writer fixed: link confirmation had shared `/account/delete`'s rate
  limit counter; it now has its own with the same rule. Parent spot check: `npm test` 1241 pass, typecheck clean.
- L6 (2026-12-09, T2 verifier, own 35 probes, baseline 99cefb9): S1-S11 and S13 met; plain sign-in, sign-out,
  deletion and the invite gate unchanged against the baseline. Blocker B1 (S12): an expired pending confirmation was
  not deleted although the privacy text said it is kept only until confirmed or expired. Advisories: A1 a cancelled
  callback leaves its `oauth_states` row until it expires (baseline too); A2 S6's notice is reachable only through a
  race (the start refuses first); A3 a move that throws after the confirmation is consumed needs a new link; A4 logs
  carry the deleted account's internal id. One correction batch sent for B1 and A4's wording, with the verifier's
  probes added as regression tests.
- L7 (2026-12-09, correction): expired pending confirmations are now swept wherever expired `oauth_states` are (every
  sign-in and link start) and when a confirmation is posted; no timer. The verifier's retention probe asserted
  deletion with no request at all; the parent changed it to trigger a sign-in start first, which the corrected
  privacy text promises (the verifier judged the change faithful).
- L8 (2026-12-09, recheck limited to B1): behavior met (16 own probes), no regression. Two wording gaps left, fixed by
  the parent: the privacy text now names the confirmation post as a trigger and says a cancelled sign-in attempt is
  kept until it expires; the logs text and the ADR now say the other account's id is logged when a link finds it, not
  only when it is deleted. Two more probes added (link start by another user, expired confirmation posted).
  `npm test` 1279 pass, typecheck clean. Status: complete; delivery is the user's decision.
