/** Game accounts (ADR 0007): providers, users and their identities. */

export const PROVIDERS = ["discord", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Profile data received from the provider on each sign-in. No email, no tokens (NFR-PRIV-1). */
export interface IdentityProfile {
  provider: Provider;
  /** The provider's stable user id (Discord user id, Google `sub`). */
  subject: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface User {
  id: number;
  createdAt: Date;
  displayName: string;
  avatarUrl: string | null;
}

export interface Membership {
  /** False when the user was already a member (join is idempotent). */
  created: boolean;
  joinedAt: Date;
}
