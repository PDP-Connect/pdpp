// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";

export const MINIMUM_COLLECTION_CASE = "6.15-18/minimum-independent-of-captured-collection-state";

interface SelectionInput<Details, Display> {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly details: Details;
  readonly clientDisplay?: Display;
}

const MAX_REPEAT_KEYS = 8;

/**
 * The repeat key is not verifier material. A fresh random verifier is reused only for the same
 * exact request on this active disposable fixture. The cache and all of its values are private.
 */
export function vanaSelectionRequests(mayRepeat: () => boolean) {
  const previous = new Map<string, { readonly identity: string; readonly verifier: string }>();
  return <Details, Display>(input: SelectionInput<Details, Display>, repeatKey: unknown = undefined) => {
    const extras = input.clientDisplay ? { client_display: input.clientDisplay } : {};
    let verifier: string;
    if (repeatKey === undefined) {
      verifier = randomBytes(32).toString("base64url");
    } else {
      if (typeof repeatKey !== "string" || !repeatKey || repeatKey.length > 256 || !mayRepeat()) {
        throw new Error("A repeat key needs the active disposable minimum-collection fixture");
      }
      const serialized = JSON.stringify([input.clientId, input.redirectUri, input.details, extras]);
      const identity = createHash("sha256").update(serialized).digest("hex");
      const prior = previous.get(repeatKey);
      if (prior) {
        if (prior.identity !== identity) throw new Error("The repeat key names a different fixture request");
        verifier = prior.verifier;
      } else {
        if (previous.size >= MAX_REPEAT_KEYS) throw new Error("The disposable fixture's repeat keys are full");
        verifier = randomBytes(32).toString("base64url");
        previous.set(repeatKey, { identity, verifier });
      }
    }
    return {
      verifier,
      body: {
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        response_type: "code",
        state: "synthetic-selection-state",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        authorization_details: input.details,
        ...extras,
      },
    };
  };
}
