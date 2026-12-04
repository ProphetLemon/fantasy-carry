# 0001. Runtime and language: Node.js 26 with TypeScript type stripping

- Status: Accepted
- Date: 2026-12-04

## Context

Fantasy Carry needs a web service, an ingestion job and a test suite. The first proposal was Rust. The user then asked whether plain Node.js would do ("y nodejs a secas?") and chose Node.js. The project is open source, so contributor reach matters, and the hosting target bills build minutes (ADR 0002).

## Decision

Use Node.js 26 and run TypeScript directly through native type stripping. There is no build step.

Rules that follow (see `AGENTS.md`):

- Erasable syntax only: no `enum`, no `namespace`, no constructor parameter properties.
- Relative imports include the `.ts` extension.
- ES modules (`"type": "module"` in `package.json`).
- `engines.node` is `>=26`; CI uses `actions/setup-node` with Node 26.
- Type checking is a separate step: `npm run typecheck` (`tsc --noEmit`).

## Consequences

Positive:

- One language for the server, ingestion and tests. Contributors need only Node and TypeScript.
- No compile output to build, cache or deploy.
- Avoids the Rust build minutes on Render.

Negative:

- Type stripping does not check types. Every change depends on `tsc --noEmit` in CI.
- Some TypeScript features are unavailable, so code must avoid the erasable-syntax exclusions above.
- Node 26 is a recent release; hosts and CI must provide it.

## Alternatives considered

- **Rust:** strong performance and safety, but a smaller contributor pool and slower builds on Render. Set aside by the user in favour of Node.js.
- **TypeScript with a compile step (`tsc` emit or a bundler):** works on older Node versions, but adds a build stage the project does not need.
