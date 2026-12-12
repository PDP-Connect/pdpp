// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  idsOf,
  isFanInRefusal,
  matchesResourceError,
  Observation,
  object,
  settleResourceRequests,
} from "./resource-family-kit.ts";

interface Context {
  readonly query?: Record<string, string>;
  readonly stream: string;
  readonly token: string;
}
type Variation = readonly [dimension: string, changed: Context, confirm?: (list: PdppResponse) => boolean];

const listPath = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;

function read(family: ResourcesFamily, seen: Observation, context: Context, limit: string, cursor?: string) {
  return seen.get(family, listPath(context.stream), {
    token: context.token,
    query: { ...context.query, limit, cursor },
  });
}

async function matrix(family: ResourcesFamily, seen: Observation, original: Context, changes: readonly Variation[]) {
  const first = await read(family, seen, original, "1");
  const value = object(first.json).next_cursor;
  const cursor = established(
    decodedListReply(first) &&
      object(first.json).has_more === true &&
      dataOf(first).length === 1 &&
      typeof value === "string" &&
      value,
    reason.fixture(
      "first-page-continuation-original-query",
      "A first page with a continuation in the original query context."
    )
  );
  // Start every changed context without a cursor before trying the old cursor there.
  const trials = await settleResourceRequests(
    changes.map(async ([dimension, other, confirm]) => ({
      dimension,
      other,
      confirm,
      restart: await read(family, seen, other, "100"),
    }))
  );
  for (const { dimension, restart, confirm } of trials) {
    established(
      decodedListReply(restart) && (!confirm || confirm(restart)),
      reason.fixture("successful-restart-changed", `A successful restart with changed ${dimension}.`)
    );
  }
  const mismatches = await settleResourceRequests(
    trials.map(async ({ dimension, other }) => ({
      dimension,
      reply: await read(family, seen, other, "1", cursor),
    }))
  );
  // A cursor spent or expired before the trials cannot establish why those trials refused it.
  const control = await read(family, seen, original, "1", cursor);
  established(
    decodedListReply(control) && dataOf(control).length === 1 && idsOf(control)[0] !== idsOf(first)[0],
    reason.fixture(
      "identical-context-continuation-reaching-next",
      "An identical-context continuation reaching the next distinct record."
    )
  );

  return mismatches;
}

export const PAGE_CONTEXT_CASE = defineCase(
  "page-cursor-binds-full-first-page-context",
  ["8.L2247a"],
  async (family) => {
    const owner = needed(
      family.ownerToken,
      reason.control(
        "resources.ownerToken",
        "The target supplies no owner credential for a page-cursor context matrix."
      )
    );
    const ownerQuery = needed(
      family.fixture.ownerQuery,
      reason.fixture("owner-query", "The target supplies no owner view and expansion context fixture.")
    );
    const authority = needed(
      ownerQuery.pageCursor,
      reason.fixture(
        "owner-credentials-varying-just-subject",
        "The target supplies no owner credentials varying just subject or effective scope, and no equivalent view."
      )
    );
    const { cast, streams } = family.fixture;
    const primary = needed(
      streams.find(({ name }) => name === cast.streams.primary),
      reason.fixture("primary-cursor-fixture-stream", "A primary cursor fixture stream.")
    );
    const related = needed(
      streams.find(({ name }) => name === cast.streams.related),
      reason.fixture("second-granted-cursor-fixture-stream", "A second granted cursor fixture stream.")
    );
    const seen = new Observation("One changed first-page context dimension at a time", true);
    const wanted = [primary, related].map((stream) => ({
      name: stream.name,
      fields: [...stream.requiredFields, ...stream.fields.filter((field) => !stream.requiredFields.includes(field))],
      instanceIds: stream.instanceIds,
    }));
    const oneConnection = wanted.map((stream) => ({ ...stream, instanceIds: stream.instanceIds.slice(0, 1) }));
    // Ask for the grant the case wants first. A refusal of a grant over two connections of one stream is the product's
    // answer to an optional request (Core 1184 and 1398 do not oblige it): that leg does not apply, and the cursor's
    // context is then read under one connection per stream.
    const tried = await decidingRun(async () => {
      try {
        return { grant: await grantOf(family, wanted) };
      } catch (error) {
        if (isFanInRefusal(error) && wanted.some(({ instanceIds }) => instanceIds.length > 1)) {
          return { refusal: error };
        }
        throw error;
      }
    });
    let select = wanted;
    let firstGrant: Awaited<ReturnType<typeof grantOf>>;
    if ("grant" in tried) {
      firstGrant = tried.grant;
    } else {
      select = oneConnection;
      seen.cite(
        `The grant over two connections of one stream was refused: HTTP ${tried.refusal.status} unsupported_instance_fan_in. That leg does not apply: Core 1398 says "Multiple handles authorize fan-in only when explicitly listed" and Core 1184 says "The AS resolves exactly one eligible handle or requires an explicit owner choice"; neither obliges the AS to issue a fan-in grant.`
      );
      firstGrant = await grantOf(family, select);
    }
    const otherGrant = await grantOf(family, select);
    established(
      firstGrant.grantId !== otherGrant.grantId,
      reason.fixture("two-separately-issued-grants-selection", "Two separately issued grants for the same selection.")
    );
    // Legs the owner surface may decline are decided by the product's recorded owner metadata (Core 2228, 2243) or its
    // recorded refusal; a leg the kit cannot arrange is named, never stated away.
    const ownerMetadata = async (stream: string) => {
      const reply = await seen.get(family, `/streams/${encodeURIComponent(stream)}`, { token: owner });
      if (reply.status !== 200) {
        seen.unresolved(`the owner metadata of ${stream}`);
        return undefined;
      }
      return reply;
    };
    const declares = (reply: PdppResponse, key: "expand" | "range_filters") => {
      const declared = object(object(reply.json).query)[key];
      return Array.isArray(declared) ? declared.length > 0 : Object.keys(object(declared)).length > 0;
    };
    const expansionStream = ownerQuery.expansion?.stream ?? primary.name;
    const expansionMetadata = await ownerMetadata(expansionStream);
    let expansion: NonNullable<typeof ownerQuery.expansion> | undefined;
    if (expansionMetadata && declares(expansionMetadata, "expand")) {
      expansion = needed(
        ownerQuery.expansion,
        reason.fixture("owner-query-expansion-fixture", "The target supplies no owner expansion fixture.")
      );
    } else if (expansionMetadata) {
      seen.expect(
        true,
        `The expansion legs do not apply: the owner metadata of ${expansionStream} declares no query.expand, and Core 2243 says a relation "is only expandable if declared under \`query.expand\`".`,
        "",
        [expansionMetadata]
      );
    }
    const primaryMetadata = await ownerMetadata(primary.name);
    const rangeDeclared = primaryMetadata ? declares(primaryMetadata, "range_filters") : undefined;
    if (primaryMetadata && !rangeDeclared) {
      seen.expect(
        true,
        `The range filter leg does not apply: the owner metadata of ${primary.name} declares no query.range_filters, and Core 2241 says range filters "apply only to fields declared in \`query.range_filters\`".`,
        "",
        [primaryMetadata]
      );
    }
    // A declared range filter is still optional to serve (Core 2234 "MAY accept ... range filters explicitly declared
    // by current serving metadata"; Core 2241 makes the declaration necessary, not sufficient). An owner read that
    // refuses it with 400 invalid_request leaves no range cursor to bind, as the exact filter leg below does.
    const rangeFilter = {
      stream: primary.name,
      token: owner,
      query: { "filter[created_at][gte]": "2026-01-01T00:00:00Z" },
    };
    const rangeProbe = rangeDeclared ? await read(family, seen, rangeFilter, "100") : undefined;
    const rangeRefused = !!rangeProbe && matchesResourceError(rangeProbe, "invalid_request");
    if (rangeProbe && rangeRefused) {
      seen.expect(
        true,
        `The range filter leg does not apply: the owner metadata of ${primary.name} declares query.range_filters, but the owner read refused filter[created_at][gte] with HTTP 400 invalid_request, and Core 2234 says an owner read "MAY accept ... range filters explicitly declared by current serving metadata".`,
        "",
        [rangeProbe]
      );
    }
    const exactFilter = { stream: primary.name, token: owner, query: { "filter[title]": cast.titles.sharedFirst } };
    const exactProbe = await read(family, seen, exactFilter, "100");
    const exactRefused = exactProbe.status === 400;
    if (exactRefused) {
      seen.expect(
        true,
        `The exact filter leg does not apply: the owner read refused filter[title] with HTTP 400, and Core 2234 says an owner read "MAY accept exact filters on declared top-level scalar fields".`,
        "",
        [exactProbe]
      );
    }
    // Core 2247a binds the subject too. A product whose owner route mints one subject offers no cursor a second subject
    // could meet, so that leg does not apply; the recorded owner-credential exchange is the evidence. A kit that
    // supplies neither a second subject nor that exchange leaves the leg not run.
    const subject = authority.otherSubject;
    if (!subject) {
      if (ownerQuery.ownerSubjectExchange) {
        await decidingRun(ownerQuery.ownerSubjectExchange);
        seen.expect(
          true,
          'The second-subject leg does not apply (single-owner-subject): the recorded owner-credential exchange takes only a source and returns one bearer, so the product mints one owner subject and a page cursor can never meet a second subject. Core 2247 binds "the subject and effective owner scope" of an owner token; with one subject that dimension has no second value.',
          ""
        );
      } else {
        seen.lacks(
          reason.fixture(
            "kit-lacks-second-owner",
            "The kit holds one owner token, so it cannot read the cursor under another subject."
          )
        );
      }
    }
    const ownerView = needed(
      ownerQuery.view,
      reason.fixture("owner-query-view-fixture", "The target supplies no published owner view.")
    );
    if (expansion) {
      const write = needed(
        family.controls?.write,
        reason.control(
          "resources.controls.write",
          "The target supplies no way to arrange two eligible expansion parents."
        )
      );
      await write({
        kind: "upsert",
        stream: expansion.stream,
        instanceId: cast.instances.first,
        id: "cursor-parent-control",
        data: { id: "cursor-parent-control", label: "Second expansion parent" },
      });
    }

    const client = { stream: primary.name, token: firstGrant.token };
    const ownerContext = { stream: primary.name, token: owner };
    const view = { ...ownerContext, query: { view: ownerView } };
    const expanded = expansion && {
      ...ownerContext,
      stream: expansion.stream,
      query: { "expand[]": expansion.many, [`expand_limit[${expansion.many}]`]: "1" },
    };
    const onlyExpansion = expanded && expansion && { ...expanded, query: { "expand[]": expansion.many } };
    const sync = { ...ownerContext, query: { changes_since: "beginning" } };
    const complete = await read(family, seen, sync, "100");
    const checkpoint = object(complete.json).next_changes_since;
    const prior = established(
      decodedListReply(complete) &&
        object(complete.json).has_more === false &&
        typeof checkpoint === "string" &&
        checkpoint,
      reason.fixture(
        "real-checkpoint-distinct-changes-since",
        "A real checkpoint for a distinct changes_since context."
      )
    );
    const results = [
      ...(await matrix(family, seen, client, [
        ["grant", { ...client, token: otherGrant.token }],
        ["stream", { ...client, stream: related.name }],
        ["fields", { ...client, query: { fields: "id" } }],
        ["order", { ...client, query: { order: "asc" } }],
      ])),
      ...(await matrix(family, seen, ownerContext, [
        ...(subject
          ? ([
              [
                "owner subject",
                { ...ownerContext, token: subject.token },
                (reply: PdppResponse) => dataOf(reply).some(({ id }) => id === subject.visibleId),
              ],
            ] as const satisfies readonly Variation[])
          : []),
        [
          "effective owner scope",
          { ...ownerContext, token: authority.narrowerScope.token },
          (reply) =>
            dataOf(reply).length > 0 &&
            dataOf(reply).every(({ instance_id }) => instance_id !== authority.narrowerScope.excludedInstance),
        ],
        ...(exactRefused
          ? []
          : ([
              [
                "exact filter",
                { ...ownerContext, query: { "filter[title]": cast.titles.sharedFirst } },
                (reply: PdppResponse) => dataOf(reply).some(({ id }) => id === cast.records.shared),
              ],
            ] as const satisfies readonly Variation[])),
        ...(rangeDeclared && !rangeRefused
          ? ([
              [
                "range filter",
                { ...ownerContext, query: rangeFilter.query },
                (reply: PdppResponse) => dataOf(reply).some(({ id }) => id === cast.records.shared),
              ],
            ] as const satisfies readonly Variation[])
          : []),
      ])),
      ...(await matrix(family, seen, view, [
        ["view identity", { ...view, query: { view: authority.equivalentView } }],
      ])),
      ...(onlyExpansion && expansion
        ? await matrix(family, seen, onlyExpansion, [["expand[]", { ...ownerContext, stream: expansion.stream }]])
        : []),
      ...(expanded && expansion
        ? await matrix(family, seen, expanded, [
            ["expand_limit", { ...expanded, query: { ...expanded.query, [`expand_limit[${expansion.many}]`]: "2" } }],
          ])
        : []),
      ...(await matrix(family, seen, sync, [
        ["changes_since token", { ...sync, query: { changes_since: prior } }],
        ["changes_since presence", ownerContext],
      ])),
    ];
    for (const { dimension, reply } of results) {
      seen.expectResponse(
        reply,
        matchesResourceError(reply, "invalid_cursor"),
        `Changing ${dimension} alone rejected the original cursor as invalid_cursor.`,
        `Changing ${dimension} alone did not reject the original cursor as invalid_cursor.`,
        `the page continuation with changed ${dimension}`
      );
    }
    return seen.outcome();
  }
);
