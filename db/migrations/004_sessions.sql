-- Server-side sessions and single-use OAuth sign-in attempts (NFR-SEC-2, NFR-SEC-1).
--
-- * The session cookie holds a random opaque id; only its SHA-256 hash is
--   stored, so a database leak does not yield usable cookies. A session is
--   valid while it exists, is not revoked and has not expired. Sessions
--   cascade from `users` (account deletion signs out every device, NFR-PRIV-3).
-- * `oauth_states` keeps each sign-in attempt (hash of `state`, provider and
--   PKCE verifier) for a few minutes. The callback consumes it with
--   `delete … returning`, so a state is accepted once even across instances.
-- * Expired and revoked rows are deleted opportunistically on sign-in.

create table sessions (
  id_hash bytea primary key check (octet_length(id_hash) = 32),
  user_id integer not null references users (id) on delete cascade,
  provider text not null check (provider in ('discord', 'google')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);

create index sessions_user_idx on sessions (user_id);
create index sessions_expires_idx on sessions (expires_at);

create table oauth_states (
  state_hash bytea primary key check (octet_length(state_hash) = 32),
  provider text not null check (provider in ('discord', 'google')),
  code_verifier text not null check (code_verifier <> ''),
  expires_at timestamptz not null
);

create index oauth_states_expires_idx on oauth_states (expires_at);
