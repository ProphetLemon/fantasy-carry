-- Invite-only alpha (roadmap M2 "Invited users only", ALPHA_INVITE_CODE).
--
-- A sign-in attempt records whether the browser presented the right invite
-- code when it started. Only that verdict is stored, never the code. The
-- callback creates a new account only when it is true; existing accounts sign
-- in whatever its value.

alter table oauth_states add column invited boolean not null default false;
