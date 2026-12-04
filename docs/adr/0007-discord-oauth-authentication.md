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
