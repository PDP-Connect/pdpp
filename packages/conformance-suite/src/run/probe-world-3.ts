// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The world the suite's absence probes run in (`run/absence-3.ts`): where the product's two servers are, how a request
// of each credential kind is sent, and what the run arranged first. The credential values stay here; a probe row and a
// report carry the kind only.

import type { AbsenceProbeAnswer } from "../harness/absence-probes.ts";
import type { ResourceGrant } from "../harness/families/resources.ts";
import { request } from "../harness/http.ts";
import type { ProbeWorld } from "./absence-3.ts";

export interface ProbeWorldInput {
  /** The product's origins as the run resolved them. */
  readonly addresses: { readonly as?: string; readonly rs?: string };
  /** The grant the suite obtained for the probes' client credential, with the token response it captured. */
  readonly grant?: ResourceGrant;
  readonly clientGrantStop?: NonNullable<ProbeWorld["clientGrantStop"]>;
  readonly ownerToken?: string;
  /** A seeded stream with records the grant may read. */
  readonly stream?: string;
  /** A file the seed uploaded, referenced by a record the grant may read: where it is fetched, and its media type. */
  readonly blob?: { readonly mediaType: string; readonly url: string };
  /** flip:decl. The multi-request probes (`run/flip-decl-procedures.ts`), when the run could build them. */
  readonly procedures?: (send: ProbeWorld["send"]) => NonNullable<ProbeWorld["procedures"]>;
}

const answerOf = (reply: Awaited<ReturnType<typeof request>>): AbsenceProbeAnswer => ({
  status: reply.status,
  headers: Object.fromEntries(reply.headers.entries()),
  body: reply.text,
});

export function probeWorldFor(input: ProbeWorldInput): ProbeWorld {
  const { addresses, grant, ownerToken, procedures, stream } = input;
  const issued = grant?.issuanceCapture;
  const world: ProbeWorld = {
    addresses,
    ...(input.clientGrantStop && { clientGrantStop: input.clientGrantStop }),
    arrangement: {
      ...(stream !== undefined && { stream }),
      ...(issued && { tokenResponse: answerOf(issued) }),
      ...(input.blob && { blobFetchUrl: input.blob.url, blobMediaType: input.blob.mediaType }),
    },
    async send({ body, credential, method, url, headers }) {
      const token = credential === "owner" ? ownerToken : credential === "client" ? grant?.token : undefined;
      const reply = await request(new URL(url).origin, url, {
        method,
        ...(headers && { headers: { ...headers } }),
        ...(body !== undefined && { body }), // flip:decl
        ...(token !== undefined && { token }),
      });
      return answerOf(reply);
    },
  };
  return procedures ? { ...world, procedures: procedures(world.send) } : world;
}
