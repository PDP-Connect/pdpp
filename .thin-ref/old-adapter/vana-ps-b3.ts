// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Lane b3: the inputs three conformance cases ask the target for, each read from the run's own launcher declaration,
// target configuration or the server's normal routes. Nothing here answers in place of the product.
//
//   AS-13  temporalSortDeclarations   owner stream metadata of the two temporal fixture streams, read back
//   AS-13c openClientView             this server, which is also the Resource Server that trusts its own issuer

import type {
  AuthorizationFamily,
  FamilyAdapters,
  SelectionFixture,
} from "@pdpp/conformance-suite";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE as FIXTURE } from "@pdpp/conformance-suite";
import { requireOwnerToken } from "./vana-ps-owner.ts";

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

const formatOf = (metadata: Json, field: string) =>
  object(object(object(metadata.schema)?.properties)?.[field])?.format;

/**
 * The two fixture streams that carry a cursor field distinct from the consent-time field, as the owner's stream
 * metadata shows them (Core 8, owner token: the full current document). Read from the Resource Server after the
 * boot declaration was loaded, never from the review or the grant a case judges. Each row is what the product
 * answered, a missing or different value included; the member is undefined only when a read gave no metadata
 * document at all (a failed setup read).
 *
 * This does not by itself make AS-13 judge a product whose metadata differs. The pinned suite (6e3ea3b6) exact-matches
 * these rows against its seeded declarations and returns Not run on any difference
 * (packages/conformance-suite/src/tests/selection-resolution.ts:569-579). That is a suite defect: it should fail
 * when stable owner metadata differs from the seeded temporal declaration. Until then a mangled cursor, consent
 * field or format stays Not run, which is the honest result here.
 */
export async function temporalSortDeclarations(
  read: (stream: string) => Promise<Json | undefined>
): Promise<NonNullable<SelectionFixture["temporalSortDeclarations"]> | undefined> {
  const declared = [SEEDS.dates, SEEDS.instants];
  const metadata = await Promise.all(declared.map((entry) => read(entry.stream)));
  const rows: { stream: string; cursor: string; consent: string; format: string }[] = [];
  for (const [index, entry] of declared.entries()) {
    const row = metadata[index];
    if (row === undefined) {
      return undefined;
    }
    const cursor = typeof row.cursor_field === "string" ? row.cursor_field : "";
    const consent = typeof row.consent_time_field === "string" ? row.consent_time_field : "";
    const cursorFormat = formatOf(row, cursor);
    const consentFormat = formatOf(row, consent);
    const format = typeof cursorFormat === "string" && cursorFormat === consentFormat ? cursorFormat : "";
    rows.push({ stream: entry.stream, cursor, consent, format });
  }
  return rows;
}

export interface B3Config {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
  readonly http?: Fetch;
}

/**
 * Authorization-family member for AS-13c. No deployment claim is supplied: the kit makes no claim about whether this
 * deployment is production or a test one. At the pinned suite (6e3ea3b6) S10-grant-integrity-2 therefore stays Not
 * verified, because a missing `family.deployment` stops the case before it reads the product's PAR answer
 * (packages/conformance-suite/src/tests/authorization-family-pushed-requests.ts:46-51). That is a suite defect;
 * the product's PAR answer is not observed by this case.
 */
export function vanaB3Authorization(config: B3Config): Partial<AuthorizationFamily> {
  const http = config.http ?? fetch;
  return {
    // One process serves the authorization server and the resource server, so the Resource Server that trusts the
    // issuer is this server. The owner's token for the fixture source reads its owner stream metadata.
    openClientView: async () => ({
      queryBase: `${config.baseUrl}/v1`,
      ownerToken: await requireOwnerToken(config.baseUrl, config.ownerBootstrapToken, FIXTURE.source, http),
      view: "summary",
      close: () => Promise.resolve(),
    }),
  };
}

/** Lay the lane's authorization members over a families object, leaving every other member as it was. */
export function withB3Authorization(families: Partial<FamilyAdapters>, extra: Partial<AuthorizationFamily>) {
  return families.authorization ? { ...families, authorization: { ...families.authorization, ...extra } } : families;
}
