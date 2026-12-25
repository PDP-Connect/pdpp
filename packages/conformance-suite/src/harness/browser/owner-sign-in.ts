// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner signs in to the product's pages in the suite's own browser. The kit supplies at most one input:
//
//   - a cookie presentation (`identities.owner.presentation = { kind: "cookie", name }` and a `${NAME}` credential):
//     the suite sets the cookie in its browser, on the origin of the address it names, and nowhere else;
//   - a signer (`OwnerSigner`, see `owner-signer.ts`): the suite shows the page a wallet and lets it sign only what the
//     suite's policy allows, while the kit's own sign-in page task clicks through the product's page;
//   - neither: the product's sign-in page task and secrets, as before (`signInOwner`).
//
// In every case the suite reads the result itself. The owner is signed in only when the browser ended on a declared
// origin, the product's own sign-in page is not what it shows, and a session is on the browser. A kit's word, or the
// signer's having signed, is never the result.

import type { KitIdentity } from "../kit/kit-config.ts";
import { secretOf } from "../kit/kit-config.ts";
import type { BrowserPage } from "./cdp-browser.ts";
import { addressMatches, type BrowserScript, type RanTask, signInOwner } from "./owner-pages.ts";
import { installOwnerSigner, type OwnerSigner, type SignerRecord, type SigningPolicy } from "./owner-signer.ts";

export const NO_OWNER_SIGN_IN = "The run declares no owner sign-in address, cookie presentation or signer.";

export type OwnerSignInMethod = "cookie" | "page" | "signer";

/** What the suite may keep of a sign-in: no cookie value, no signature, no message. */
export interface OwnerSignInRecord {
  readonly cookieName?: string;
  readonly method: OwnerSignInMethod;
  readonly origin: string;
  readonly ran?: readonly RanTask[];
  readonly signer?: SignerRecord;
}

export type OwnerSignInResult =
  | {
      readonly kind: "signed-in";
      readonly method: OwnerSignInMethod;
      readonly record: OwnerSignInRecord;
      /** The `Cookie` header the owner's later requests to the product carry. Private to the run; never in `record`. */
      readonly session: { readonly cookie: string; readonly origin: string };
    }
  | { readonly kind: "refused"; readonly method?: OwnerSignInMethod; readonly reason: string; readonly signer?: SignerRecord }
  | { readonly kind: "not-run"; readonly reason: string };

const withoutQuery = (address: string) => {
  const { origin, pathname } = new URL(address);
  return `${origin}${pathname}`;
};

const originOf = (address: string): string | undefined => {
  try {
    return new URL(address).origin;
  } catch {
    return undefined;
  }
};

async function presentCookie(options: {
  readonly address: string;
  readonly identity: KitIdentity;
  readonly origins: ReadonlySet<string>;
  readonly page: BrowserPage;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  readonly signInAddress: string | undefined;
  readonly values: Readonly<Record<string, string>>;
}): Promise<OwnerSignInResult> {
  const { address, identity, origins, page, script, secrets, signInAddress, values } = options;
  const refused = (reason: string): OwnerSignInResult => ({ kind: "refused", method: "cookie", reason });
  const name = identity.presentation?.name;
  if (name === undefined || !/^[\w.-]+$/u.test(name)) {
    return refused("The cookie presentation names no cookie; it needs a plain cookie name.");
  }
  const reference = identity.credential;
  const value = secretOf(reference, secrets);
  if (value === undefined || value === "") {
    return refused(
      reference?.startsWith("${") ? `The run does not supply ${reference}, the credential of the cookie presentation.` : "The cookie presentation needs a credential written as a NAME reference in braces after a dollar sign."
    );
  }
  const origin = originOf(address);
  if (origin === undefined || !origins.has(origin)) {
    return refused(`The address for the cookie is on ${origin ?? "(not an address)"}, which is not one of the origins the product declared. No cookie was set.`);
  }
  // Host-only, for this address alone; the browser's own profile is new for each run.
  const set = (await page.send("Network.setCookie", { name, value, url: address, httpOnly: true, sameSite: "Lax", ...(origin.startsWith("https:") && { secure: true }) })) as {
    success?: boolean;
  };
  if (set.success !== true || !(await page.cookieHeader(address)).includes(`${name}=`)) {
    return refused("The browser did not accept the cookie.");
  }
  await page.navigate(address);
  const landed = await page.url().catch(() => "");
  const landedOrigin = originOf(landed);
  if (landedOrigin === undefined || !origins.has(landedOrigin)) {
    return refused(`The owner's page ended on ${landedOrigin ?? "(not an address)"}, which is not one of the origins the product declared.`);
  }
  const sentToSignIn =
    (signInAddress !== undefined && withoutQuery(landed) === withoutQuery(signInAddress)) ||
    script.some(({ task, match }) => task === "sign-in" && addressMatches(match.replace(/\{([A-Za-z][A-Za-z0-9_.]*)\}/gu, (whole, key: string) => values[key] ?? whole), landed));
  if (sentToSignIn) {
    return refused("The product sent the owner to its sign-in page, so it did not accept the cookie as a signed-in owner.");
  }
  const cookie = await page.cookieHeader(address);
  if (!cookie.includes(`${name}=`)) {
    return refused("The product cleared the cookie when the owner's page was opened, so it did not accept it.");
  }
  return { kind: "signed-in", method: "cookie", record: { method: "cookie", origin, cookieName: name }, session: { cookie, origin } };
}

/**
 * Sign the owner in, in the suite's browser, by whichever input the run supplies. `address` is where the owner is
 * presented (a cookie) or starts (a signer); `signInAddress` is the product's own sign-in page, when it has one.
 */
export async function signOwnerIn(options: {
  readonly address: string;
  readonly identity: KitIdentity | undefined;
  readonly origins: ReadonlySet<string>;
  readonly endingNotice?: string;
  readonly page: BrowserPage;
  readonly policy?: Partial<SigningPolicy>;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  readonly signInAddress: string | undefined;
  readonly signer?: OwnerSigner;
  readonly values: Readonly<Record<string, string>>;
}): Promise<OwnerSignInResult> {
  const { address, identity, origins, page, policy, script, secrets, signInAddress, signer, values } = options;
  const cookie = identity?.presentation?.kind === "cookie";
  if (cookie && signer !== undefined) {
    return { kind: "refused", reason: "The run supplies both a cookie presentation and a signer for the owner; the suite takes one input, not two." };
  }
  if (cookie) {
    return presentCookie({ address, identity, origins, page, script, secrets, signInAddress, values });
  }
  if (signInAddress === undefined) {
    return { kind: "not-run", reason: NO_OWNER_SIGN_IN };
  }
  const start = origins.has(originOf(signInAddress) ?? "") ? signInAddress : undefined;
  if (start === undefined) {
    return { kind: "refused", reason: `The sign-in address is not on an origin the product declared. No command ran and no secret was typed.` };
  }
  const method: OwnerSignInMethod = signer === undefined ? "page" : "signer";
  const installed = signer === undefined ? undefined : await installOwnerSigner({ origins, page, signer, ...(policy && { policy }) });
  let outcome: Awaited<ReturnType<typeof signInOwner>>;
  try {
    outcome = await signInOwner({ origins, page, script, secrets, startUrl: start, values, ...(options.endingNotice !== undefined && { endingNotice: options.endingNotice }) });
  } catch (error) {
    await installed?.stop();
    throw error;
  }
  const record = await installed?.stop();
  if (!outcome.signedIn) {
    return { kind: "refused", method, reason: outcome.reason ?? "The page did not move on.", ...(record && { signer: record }) };
  }
  if (record !== undefined && record.signatures === 0) {
    return { kind: "refused", method, reason: "The page signed the owner in without asking the signer, so the signer did not sign the owner in.", signer: record };
  }
  const origin = new URL(start).origin;
  return {
    kind: "signed-in",
    method,
    record: { method, origin, ran: outcome.ran, ...(record && { signer: record }) },
    session: { cookie: await page.cookieHeader(start), origin },
  };
}
