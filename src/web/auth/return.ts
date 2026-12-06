/**
 * The one place a sign-in may return to (odd/tasks/m4-public-beta.md S6(a), rule L2): a league invite page,
 * `/leagues/join/<code>`. Nothing else has a return path, and no redirect target ever comes from the callback request.
 *
 * The target is chosen when the sign-in starts (`/auth/:provider?return=…`), checked here, carried in the signed
 * state cookie (so it cannot be changed or forged) and checked again at the callback. Only the invite code travels:
 * the path is rebuilt from it, so the redirect is always a fixed prefix plus 16 URL-safe characters (no scheme,
 * host, slash, dot, backslash or control character can be in it).
 */

/** Path of the invite link; the request log replaces what follows it (the code) with a placeholder. */
export const INVITE_PATH = '/leagues/join/';
/** Invite codes are 16 base64url characters (`src/leagues`); anything else is not an invite code. */
export const INVITE_CODE = /^[A-Za-z0-9_-]{16}$/;

/** The invite code of a valid invite path, exactly `/leagues/join/<code>`; null for any other value. */
export function inviteCodeOfReturn(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith(INVITE_PATH)) return null;
  const code = value.slice(INVITE_PATH.length);
  return INVITE_CODE.test(code) ? code : null;
}

/** The invite path for a code, or null when it is not a valid code. */
export function inviteReturnPath(code: unknown): string | null {
  return typeof code === 'string' && INVITE_CODE.test(code) ? `${INVITE_PATH}${code}` : null;
}
