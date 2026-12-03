# 0007. Authentication with Discord OAuth

- Status: Proposed
- Date: 2026-12-04

## Context

Players need accounts to hold cards, items and lineups. Render's free plan blocks SMTP ports, so email delivery (password reset, magic links) is not available without a paid plan or another provider (`docs/game-design.md` §9). The project must also meet basic GDPR duties: privacy policy, account deletion and minimal stored data (game-design §9). A Discord bot is planned later (game-design §10), and the target community already uses Discord.

## Decision

Proposed:

- Sign in with Discord OAuth. No passwords and no email login.
- Store the minimum needed: the stable Discord user ID. Whether to also store a display name or avatar is open and needs user confirmation.
- Support account deletion, which removes the stored Discord data and the user's game data.
- Document the data kept in the privacy policy.

## Consequences

Positive:

- No SMTP, no password storage, and no password-reset flow to secure.
- Fits the fan community and the planned Discord bot.
- Less personal data to protect.

Negative:

- Users must have a Discord account.
- Login depends on Discord's availability and policies.
- GDPR duties still apply to the Discord data we keep.
- The Discord application must be registered and its credentials managed.

## Alternatives considered

- **Email and password:** needs SMTP for resets and password storage. Rejected for the free plan.
- **Magic link by email:** needs SMTP. Rejected for the same reason.
- **Other OAuth providers (Google, Twitch):** not evaluated in this record.
