# 0007. Authentication with Discord and Google OAuth

- Status: Accepted (confirmed by the maintainer on 2026-12-04: "discord y google")
- Date: 2026-12-04

## Context

Players need accounts to hold cards, items and lineups. Render's free plan blocks SMTP ports, so email delivery (password reset, magic links) is not available without a paid plan or another provider (`docs/game-design.md` §9). The project must also meet basic GDPR duties: privacy policy, account deletion and minimal stored data. A Discord bot is planned later, and the target community already uses Discord; Google covers people without a Discord account.

Own username/password accounts were discussed with the maintainer and postponed: they require secure password storage (argon2id), an email provider for password reset (plus SPF/DKIM on a domain), more personal data (email) and about a week of extra work before the LEC 2027 Winter alpha, and they make mass account creation (welcome-pack farming, undecided rule U11) easier.

## Decision

- Sign in with **Discord OAuth** and **Google OAuth (OpenID Connect)**, both from the alpha. No passwords and no email login.
- Request the minimum scopes: Discord `identify`; Google `openid profile` (no `email` scope).
- Data model ready for more providers: a `users` table for the game account and a `user_identities` table with `(provider, subject)` unique, pointing to one user. Adding username/password or another provider later is adding a provider, not a migration of accounts.
- Store only the provider subject id, display name and avatar URL. No email, no tokens kept after login.
- One account per provider identity. Linking a Discord and a Google identity to the same account is out of scope for the alpha.
- Account deletion removes the user, its identities and its game data; the privacy policy lists the data kept.

## Consequences

Positive:

- No SMTP, no password storage, and no password-reset flow to secure.
- Covers both the Discord community and people without Discord.
- Little personal data to protect; adding own accounts later does not change the user model.

Negative:

- Two OAuth applications must be registered and their credentials managed (Discord Developer Portal; Google Cloud OAuth client with a consent screen). Credentials live in environment variables, never in the repository.
- Login depends on both providers' availability and policies.
- One person can hold two accounts (one per provider) until identity linking exists; fairness rules count accounts, not people.
- GDPR duties still apply to the provider data we keep.

## Alternatives considered

- **Email and password (own accounts):** postponed, see Context. The identities table keeps the door open.
- **Magic link by email:** needs an email provider. Rejected for now.
- **Passkeys:** no passwords and phishing-resistant, but account recovery is harder. Not for the alpha.
- **Discord only:** simpler, but excludes people without Discord.

## Amendment (2026-12-09): identity linking

Status: Accepted (requested by the maintainer on 2026-12-09, `odd/tasks/account-linking.md` S1; rule for an identity that already has an account chosen by the maintainer, S2).

Linking a Discord and a Google identity to one account is now in scope; the decision "Linking ... is out of scope for the alpha" above is replaced by this amendment.

- **Explicit only.** No email is ever requested (minimum scopes unchanged), so identities are never matched by email. A signed-in player links another provider from the account page (`POST /auth/:provider/link`, CSRF token, auth rate limit). From then on, signing in with either provider opens the same account.
- **One identity per provider and account.** Linking a provider the account already has is refused and changes nothing.
- **Bound to the browser and the user.** A link attempt is an ordinary sign-in attempt (signed state cookie, single-use hashed `state`, PKCE) that also stores the linking user's id server-side (`oauth_states.link_user_id`, migration 010). The callback exchanges the code only when the current session is still that user's. It never creates an account (the invite-only gate does not apply) and never starts a session. A cancelled, failed, reused or expired attempt changes nothing.
- **An identity that already has its own account (S2).** The player sees what that other account holds (display name; competitions joined, cards, leagues, saved lineups, unopened packs) and confirms with the account-deletion phrase. In one transaction the other account is deleted exactly as account deletion deletes it (`deleteUser`: all its data, identities and sessions) and the identity moves to the account the player linked from, which keeps its progress. The pending confirmation is server-side (`account_link_confirmations`, token stored hashed), single-use, bound to the user, expires after 10 minutes and is rate limited like account deletion. Expired confirmations, like expired attempts, are deleted the next time anyone starts a sign-in or a link (and when a confirmation is posted); there is no timer. A wrong phrase, another user, an expired or reused confirmation, or an identity that changed hands meanwhile changes nothing.
- **Fairness.** Welcome-pack claims stay per identity hash and survive account deletion, so linking never grants a second welcome pack. Logs carry internal user ids only (including the id of another account found by a link request or deleted by a link confirmation), never provider ids, names or tokens.
- **Consequence.** The negative consequence "One person can hold two accounts (one per provider) until identity linking exists" now applies only to players who do not link their identities.
