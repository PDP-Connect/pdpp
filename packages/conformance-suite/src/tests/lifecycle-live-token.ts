// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";

/** The credentials a client holds for a grant: the access token it would use now, and the refresh token to renew it. */
export interface HeldCredentials {
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
}

export const credentialsOf = (grant: LifecycleGrantFixture): HeldCredentials => ({
  accessToken: grant.accessToken,
  refreshToken: grant.refreshToken,
});

/**
 * What a real client does when its access token has run out before the grant has: it exchanges its refresh token at
 * the ordinary token endpoint. Core fixes no access-token lifetime, only that a grant's ending ends read access
 * (spec-core.md:1571), so a case that needs to read near a distant grant ending must not ask the product for a long
 * token; it asks for the grant ending and renews the token it holds when it needs one.
 *
 * Returns the renewed credentials, or null when no exchange was possible or it did not return a usable token. A
 * caller that gets null has no token to read with and has observed nothing about the grant; it must not fail the
 * product for that.
 */
export async function renewedCredentials(
  fixture: LifecycleFixture,
  held: HeldCredentials
): Promise<HeldCredentials | null> {
  if (!(fixture.exchangeRefresh && held.refreshToken)) {
    return null;
  }
  const reply = await fixture.exchangeRefresh(held.refreshToken);
  if (reply.status !== 200 || typeof reply.accessToken !== "string" || reply.accessToken === "") {
    return null;
  }
  return { accessToken: reply.accessToken, refreshToken: reply.refreshToken ?? held.refreshToken };
}

/** Move the controlled clock to `at`, then renew the held token there, as a client reading at that time would. */
export async function renewedAt(
  fixture: LifecycleFixture,
  held: HeldCredentials,
  at: number
): Promise<HeldCredentials | null> {
  await fixture.advanceTo(at);
  return renewedCredentials(fixture, held);
}
