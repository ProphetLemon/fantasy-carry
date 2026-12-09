-- Account linking (odd/tasks/account-linking.md, ADR 0007 amendment of 2026-12-09).
--
-- * A link attempt is a sign-in attempt (`oauth_states`, single-use, state
--   hashed, PKCE) that also records the account that started it. The callback
--   changes nothing unless the current session is still that account's. The
--   row cascades with the account.
-- * Linking an identity that belongs to another account needs a confirmation
--   (S8): a pending row, keyed by the SHA-256 hash of a random token handed to
--   the browser, bound to the account that confirms (`user_id`) and naming the
--   account to delete (`other_user_id`) and the identity to move. It is
--   consumed with `delete … returning` (single-use) and expires after 10
--   minutes. Deleting either account removes it.

alter table oauth_states add column link_user_id integer references users (id) on delete cascade;

create table account_link_confirmations (
  token_hash bytea primary key check (octet_length(token_hash) = 32),
  user_id integer not null references users (id) on delete cascade,
  other_user_id integer not null references users (id) on delete cascade,
  provider text not null check (provider in ('discord', 'google')),
  subject text not null check (subject <> ''),
  expires_at timestamptz not null,
  check (user_id <> other_user_id)
);

create index account_link_confirmations_user_idx on account_link_confirmations (user_id);
create index account_link_confirmations_other_user_idx on account_link_confirmations (other_user_id);
create index account_link_confirmations_expires_idx on account_link_confirmations (expires_at);
create index oauth_states_link_user_idx on oauth_states (link_user_id);
