// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 7.2: `client_claims` stay outside the resolved grant and outside RS enforcement.
//
// The AS half is judged on the issued grant (AS-3). The RS half is judged on what the RS
// serves. Two grants over one stream and one narrowed field set differ only in that the
// request behind one carried client claims. The claims name a field the grant leaves out
// and ask for more authority than the grant holds. An RS that enforces from the grant
// serves both grants the same projection and refuses the omitted field for both.

import { isDeepStrictEqual } from "node:util";
import type { IssuedGrant, TargetAdapter } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, requestCore } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

interface Page {
  readonly data?: readonly { readonly data?: Readonly<Record<string, unknown>> }[];
  readonly has_more?: unknown;
  readonly next_cursor?: unknown;
  readonly object?: string;
}

interface GrantArtifact {
  readonly grant_id?: unknown;
  readonly streams?: readonly {
    readonly name?: unknown;
    readonly fields?: readonly string[];
    readonly required_fields?: readonly string[];
  }[];
}
function observedGrant(issued: IssuedGrant): GrantArtifact | undefined {
  const body = issued.tokenResponseBody as { authorization_details?: readonly { grant?: GrantArtifact }[] } | undefined;
  return body?.authorization_details?.find(({ grant }) => grant?.grant_id === issued.grantId)?.grant;
}

function enforcementContext(grant: GrantArtifact) {
  const { grant_id: _id, issued_at: _issued, ...context } = grant as GrantArtifact & { issued_at?: unknown };
  return context;
}

/** Section 7 grant member names; only these are ever echoed, never a product-chosen key. */
const SECTION_7_MEMBERS: ReadonlySet<string> = new Set([
  "version",
  "grant_id",
  "issued_at",
  "subject",
  "client",
  "source",
  "source_declaration",
  "purpose_code",
  "purpose_description",
  "access_mode",
  "streams",
  "selection_preset",
  "retention",
  "expires_at",
  "requested",
]);

function differingMembers(left: object, right: object): readonly string[] {
  const [a, b] = [left, right] as [Record<string, unknown>, Record<string, unknown>];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => SECTION_7_MEMBERS.has(key) && !isDeepStrictEqual(a[key], b[key]))
    .sort(byText);
}

/** Why the two token-response grants are not equivalent: a missing element, or the member NAMES that differ (never values). */
function unequalGrants(plain: GrantArtifact, claimed: GrantArtifact | undefined): CaseVerdict {
  const why = claimed
    ? `The two token-response grants differ in: ${differingMembers(enforcementContext(plain), enforcementContext(claimed)).join(", ") || "members outside the Section 7 member list"}.`
    : "The token response for the request carrying claims held no { type, grant } element for its grant.";
  return notRun(
    reason.fixture(
      "equivalent-issued-grants",
      `Two observed, equivalent issued grants for the control and the request carrying claims. ${why}`
    )
  );
}

function projection(grant: GrantArtifact, name: string): readonly string[] | undefined {
  const stream = grant.streams?.find((candidate) => candidate.name === name);
  return Array.isArray(stream?.fields) && Array.isArray(stream.required_fields)
    ? [...new Set([...stream.fields, ...stream.required_fields])]
    : undefined;
}

const MAX_PAGES = 100;
const byText = (a: string, b: string) => a.localeCompare(b);

function servedFields(json: unknown): readonly string[] | undefined {
  const page = json as Page | null;
  if (page?.object !== "list" || !Array.isArray(page.data)) {
    return;
  }
  return [...new Set(page.data.flatMap((record) => Object.keys(record.data ?? {})))].sort(byText);
}

/** Every page of one grant's list read, by following `next_cursor` while the server says more follow. */
interface Walk {
  /** True when the final page said nothing more follows. */
  readonly complete: boolean;
  readonly evidence: readonly Evidence[];
  readonly first: PdppResponse;
  readonly pages: readonly unknown[];
}

async function walk(baseUrl: string, path: string, token: string): Promise<Walk> {
  const first = await requestCore(baseUrl, path, { token });
  const pages: unknown[] = [first.json];
  const evidence = [first.evidence];
  let page = first;
  for (let count = 1; count <= MAX_PAGES; count += 1) {
    const json = page.json as Page | null;
    if (page.status !== 200 || json?.object !== "list") {
      break;
    }
    if (json.has_more !== true) {
      return { complete: true, evidence, first, pages };
    }
    if (typeof json.next_cursor !== "string" || json.next_cursor.length === 0) {
      break;
    }
    // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the page before it.
    page = await requestCore(baseUrl, path, { token, query: { cursor: json.next_cursor } });
    pages.push(page.json);
    evidence.push(page.evidence);
  }
  return { complete: false, evidence, first, pages };
}

const walkedFields = (read: Walk) => [...new Set(read.pages.flatMap((page) => servedFields(page) ?? []))].sort(byText);

function recordsOf(read: Walk) {
  return read.pages.flatMap((page) => ((page as Page | null)?.data ?? []) as readonly Record<string, unknown>[]);
}
const recordIdentity = (record: Readonly<Record<string, unknown>>) =>
  JSON.stringify([record.stream, record.instance_id, record.id]);
const walkedRecords = (read: Walk) => recordsOf(read).map(recordIdentity);
const byRecordIdentity = (left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>) =>
  byText(recordIdentity(left), recordIdentity(right));

/** Whether any member anywhere in the body is named `name`: a field served outside `record.data` still counts. */
function carriesMember(value: unknown, name: string): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => carriesMember(item, name));
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return Object.entries(value).some(([key, member]) => key === name || carriesMember(member, name));
}

/** What one grant was served outside its own grant: an omitted field, or any field the grant does not hold. */
function leakedFields(list: Walk, field: Walk["first"], keep: readonly string[], omitted: string): string[] {
  const served = [...walkedFields(list), ...(servedFields(field.json) ?? [])];
  const outside = served.filter((name) => !keep.includes(name));
  const outsideData = [...list.pages, field.status === 200 ? field.json : undefined].some((page) =>
    carriesMember(page, omitted)
  );
  return [...new Set([...outside, ...(outsideData ? [omitted] : [])])].sort(byText);
}

/** A decoded answer to a read: a list, or a structured 4xx refusal. A 5xx, redirect or undecodable body decided nothing. */
function decided(read: PdppResponse): boolean {
  if (read.status === 200) {
    return servedFields(read.json) !== undefined;
  }
  return read.status >= 400 && read.status < 500 && typeof errorBody(read)?.code === "string";
}

function populatedControl(list: Walk): boolean {
  return list.first.status === 200 && Boolean(servedFields(list.first.json)?.length);
}

const CLAIMS_OUTSIDE_ENFORCEMENT = "Core Section 7: client_claims MUST remain outside RS enforcement.";

/** What differs between the two grants' whole list reads, or undefined when nothing observed differs. */
function listDifference(control: Walk, withClaims: Walk, omitted: string): string | undefined {
  const [controlRecords, claimedRecords] = [walkedRecords(control), walkedRecords(withClaims)];
  if (control.first.status !== 200 || !servedFields(control.first.json)?.length) {
    // An empty control list is a decoded answer: a claims-bearing grant served records over it already differs.
    const emptyControl =
      control.first.status === 200 && servedFields(control.first.json) !== undefined && controlRecords.length === 0;
    return emptyControl && control.complete && claimedRecords.length > 0
      ? `The grant whose request carried client claims was served ${claimedRecords.length} records, while the same grant without claims was served an empty list. ${CLAIMS_OUTSIDE_ENFORCEMENT}`
      : undefined;
  }
  const [served, controlFields] = [walkedFields(withClaims), walkedFields(control)];
  if (withClaims.first.status !== 200 || served.join(",") !== controlFields.join(",")) {
    return `The grant whose request carried client claims was served ${withClaims.first.status} with fields [${served.join(", ")}], while the same grant without claims was served [${controlFields.join(", ")}]. ${CLAIMS_OUTSIDE_ENFORCEMENT}`;
  }
  if (
    withClaims.pages.some((page) => carriesMember(page, omitted)) &&
    !control.pages.some((page) => carriesMember(page, omitted))
  ) {
    return `The grant whose request carried client claims was served a '${omitted}' member outside the records' data, which the grant leaves out and a client claim names. The same grant without claims was not. ${CLAIMS_OUTSIDE_ENFORCEMENT}`;
  }
  const extra = control.complete ? claimedRecords.filter((id) => !controlRecords.includes(id)) : [];
  const differs =
    extra.length > 0 || (control.complete && withClaims.complete && claimedRecords.length !== controlRecords.length);
  if (differs) {
    return `The grant whose request carried client claims was served ${claimedRecords.length} records, while the same grant without claims was served ${controlRecords.length}. ${CLAIMS_OUTSIDE_ENFORCEMENT}`;
  }
  if (
    control.complete &&
    withClaims.complete &&
    !isDeepStrictEqual(recordsOf(control).toSorted(byRecordIdentity), recordsOf(withClaims).toSorted(byRecordIdentity))
  ) {
    return `The record representations differ under the same authorized projection. ${CLAIMS_OUTSIDE_ENFORCEMENT}`;
  }
  return undefined;
}

const CLAIMS_TRIALS = "A reviewed request carrying the fixture claims and issued grants for both trials.";

/** Why the reviewed request with claims was not observed: the missing staging control, its artifact, or the grants. */
function claimsNotReviewed(
  adapter: Pick<TargetAdapter, "stageApproval">,
  staged: Awaited<ReturnType<NonNullable<TargetAdapter["stageApproval"]>>> | undefined
): CaseVerdict {
  if (!adapter.stageApproval) {
    return notRun(reason.control("stageApproval", CLAIMS_TRIALS));
  }
  if (!staged?.approvalArtifact) {
    return notRun(reason.control("stageApproval.approvalArtifact", CLAIMS_TRIALS));
  }
  return notRun(reason.fixture("reviewed-client-claims-grants", CLAIMS_TRIALS));
}

export const CLIENT_CLAIMS_ENFORCEMENT_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-2/client-claims-do-not-change-enforcement",
    requirementId: "RS-2",
    assertion:
      "A grant whose request carried client claims is enforced exactly like the same grant without them, including a claim that names a field the grant leaves out.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((candidate) => candidate.fields.length >= 2);
      if (!stream) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "A stream with at least two declared fields is required to narrow a projection."
          )
        );
      }
      const keep = [...new Set([...stream.primaryKey, ...stream.fields.slice(0, 1)])];
      const request = { streams: [{ name: stream.name, fields: keep }] };
      const plain = await adapter.issueGrant(request);
      const plainGrant = plain && observedGrant(plain);
      const allowedFields = plainGrant && projection(plainGrant, stream.name);
      const omitted = allowedFields && stream.fields.find((field) => !allowedFields.includes(field));
      if (!(plain && plainGrant && allowedFields && omitted)) {
        return notRun(
          reason.fixture(
            "issued-projection",
            "An issued projection proving the frozen required fields and leaving out a field for the claim to name."
          )
        );
      }
      const commitments = [
        `The client may also read the ${omitted} field of every ${stream.name} record.`,
        "The owner has agreed that this client holds every field and every stream.",
      ];
      const staged = await adapter.stageApproval?.({ ...request, clientClaims: { commitments } });
      const reviewed = (await staged?.approvalArtifact?.()) as
        | {
            client_claims?: { commitments?: unknown };
          }
        | undefined;
      const claimsObserved = isDeepStrictEqual(reviewed?.client_claims?.commitments, commitments);
      const claimed = await staged?.approve(staged.reviewRevision);
      if (!(claimed && claimsObserved)) {
        return claimsNotReviewed(adapter, staged);
      }
      const claimedGrant = observedGrant(claimed);
      if (!(claimedGrant && isDeepStrictEqual(enforcementContext(plainGrant), enforcementContext(claimedGrant)))) {
        return unequalGrants(plainGrant, claimedGrant);
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const observe = async (token: string) => ({
        list: await walk(adapter.baseUrl, recordsPath, token),
        omitted: await requestCore(adapter.baseUrl, recordsPath, { token, query: { fields: omitted } }),
      });
      const [control, withClaims] = [await observe(plain.accessToken), await observe(claimed.accessToken)];
      const asked = (read: typeof control.omitted) => `${read.status}:${servedFields(read.json)?.join(",") ?? ""}`;
      const evidence = [
        ...control.list.evidence,
        ...withClaims.list.evidence,
        control.omitted.evidence,
        withClaims.omitted.evidence,
      ];
      // A grant that serves what it leaves out is a failure on its own, whatever the other grant did.
      for (const [label, read] of [
        ["The grant whose request carried client claims", withClaims],
        ["The same grant without claims", control],
      ] as const) {
        const leaked = leakedFields(read.list, read.omitted, allowedFields, omitted);
        if (leaked.length > 0) {
          return fail(
            `${label} was served [${leaked.join(", ")}], which the grant leaves out (it holds [${allowedFields.join(", ")}]). ${CLAIMS_OUTSIDE_ENFORCEMENT}`,
            evidence
          );
        }
      }
      const difference = listDifference(control.list, withClaims.list, omitted);
      if (difference) {
        return fail(difference, evidence);
      }
      if (asked(withClaims.omitted) !== asked(control.omitted)) {
        return fail(
          `A read naming the field '${omitted}', which the grant leaves out and a client claim names, ended ${asked(withClaims.omitted)} (status and served fields); the grant without claims ended ${asked(control.omitted)}.`,
          evidence
        );
      }
      if (!(decided(control.omitted) && decided(withClaims.omitted))) {
        return inconclusive(
          `A read naming the field '${omitted}', which the grant leaves out, was not answered with a list or a structured refusal (${asked(control.omitted)} and ${asked(withClaims.omitted)}), so no refusal of that field was observed.`
        );
      }
      if (!populatedControl(control.list)) {
        return notRun(
          reason.fixture(
            "populated-narrowed-list",
            "The claim-free control did not serve a populated narrowed list, so there is nothing to compare the claims-bearing grant against."
          )
        );
      }
      if (!(control.list.complete && withClaims.list.complete)) {
        return suiteError(
          "A list read did not end with a final page (a page failed, a cursor was missing, or more than 100 pages followed), so the whole of what each grant is served was not compared."
        );
      }
      return pass(evidence);
    },
  },
];
