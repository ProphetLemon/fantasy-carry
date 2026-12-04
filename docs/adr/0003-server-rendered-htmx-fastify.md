# 0003. Server-rendered HTML with htmx on Fastify

- Status: Accepted (confirmed by the maintainer on 2026-12-04)
- Date: 2026-12-04

## Context

`docs/game-design.md` §9 proposes one service with server-rendered templates, htmx and no SPA. The game has forms, weekly lineups, lock states and pack openings. The team is small and the code is open source.

## Decision

Proposed: build pages as server-rendered HTML. Use htmx for partial updates (for example, swapping a lineup slot without a full reload). Use Fastify as the HTTP framework.

Still open before the first page: choose the template engine (Eta or Nunjucks, as listed in game-design §9).

No SPA framework. No separate client build.

## Consequences

Positive:

- One deployable service and one language (ADR 0001).
- HTML is the primary output, which keeps accessibility and i18n review in the markup.
- Fastify brings schema-based validation for request bodies.

Negative:

- htmx partial-update patterns need discipline, or the markup becomes hard to follow.
- Rich interactions (drag-and-drop lineup building) are harder without client-side state.
- Fastify is a new dependency; per `AGENTS.md`, the change that adds it must state the reason.
- Template engine still undecided.

## Alternatives considered

- **SPA (React, Vue or Svelte against a JSON API):** more client control, but two codebases and a client build. Rejected by game-design §9 for this scope.
- **Express:** familiar, but weaker built-in validation than Fastify.
- **Plain `node:http`:** no dependencies, but routing, validation and error handling would be built by hand.
