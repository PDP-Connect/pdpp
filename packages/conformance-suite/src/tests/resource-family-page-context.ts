// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { CaseStop, established, needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  idsOf,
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

type Result = Awaited<ReturnType<typeof matrix>>[number];

/**
 * Run one group of page-context dimensions on its own inputs. A group whose inputs are absent records what it lacks
 * and runs nothing; a failure in any other group still decides the case, and a lacking group never turns it into a pass.
 */
async function dimensions(seen: Observation, run: () => Promise<Result[]>): Promise<Result[]> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.outcome === "not-run") {
      const { reason: need } = error.outcome;
      if (!need.code.startsWith("blocked-by:")) {
        seen.lacks(need as Reason<NeedCode>);
        return [];
      }
    }
    throw error;
  }
}

export const PAGE_CONTEXT_CASE = defineCase(
  "page-cursor-binds-full-first-page-context",
  ["8.L2247a"],
  async (family) => {
    const { cast, streams } = family.fixture;
    const primary = needed(
      streams.find(({ name }) => name === cast.streams.primary),
      reason.fixture("primary-cursor-fixture-stream", "A primary cursor fixture stream.")
    );
    const related = needed(
      streams.find(({ name }) => name === cast.streams.related),
      reason.fixture("second-granted-cursor-fixture-stream", "A second granted cursor fixture stream.")
    );
    const select = [primary, related].map((stream) => ({
      name: stream.name,
      fields: [...stream.requiredFields, ...stream.fields.filter((field) => !stream.requiredFields.includes(field))],
      instanceIds: stream.instanceIds,
    }));
    const firstGrant = await grantOf(family, select);
    const otherGrant = await grantOf(family, select);
    established(
      firstGrant.grantId !== otherGrant.grantId,
      reason.fixture("two-separately-issued-grants-selection", "Two separately issued grants for the same selection.")
    );
    const seen = new Observation("One changed first-page context dimension at a time", true);

    const client = { stream: primary.name, token: firstGrant.token };
    const owner = () =>
      needed(
        family.ownerToken,
        reason.control(
          "resources.ownerToken",
          "The target supplies no owner credential for a page-cursor context matrix."
        )
      );
    const ownerContext = () => ({ stream: primary.name, token: owner() });
    const ownerQuery = () =>
      needed(
        family.fixture.ownerQuery,
        reason.fixture("owner-query", "The target supplies no owner view and expansion context fixture.")
      );
    const authority = () =>
      needed(
        ownerQuery().pageCursor,
        reason.fixture(
          "owner-credentials-varying-just-subject",
          "The target supplies no owner credentials varying just subject or effective scope, and no equivalent view."
        )
      );
    const expansionInputs = () => {
      const expansion = needed(
        ownerQuery().expansion,
        reason.fixture("owner-query-expansion-fixture", "The target supplies no owner expansion fixture.")
      );
      const write = needed(
        family.controls?.write,
        reason.control(
          "resources.controls.write",
          "The target supplies no way to arrange two eligible expansion parents."
        )
      );
      return { expansion, write };
    };

    const results = [
      ...(await dimensions(seen, () =>
        matrix(family, seen, client, [
          ["grant", { ...client, token: otherGrant.token }],
          ["stream", { ...client, stream: related.name }],
          ["fields", { ...client, query: { fields: "id" } }],
          ["order", { ...client, query: { order: "asc" } }],
        ])
      )),
      ...(await dimensions(seen, () => {
        const context = ownerContext();
        const { otherSubject, narrowerScope } = authority();
        return matrix(family, seen, context, [
          [
            "owner subject",
            { ...context, token: otherSubject.token },
            (reply) => dataOf(reply).some(({ id }) => id === otherSubject.visibleId),
          ],
          [
            "effective owner scope",
            { ...context, token: narrowerScope.token },
            (reply) =>
              dataOf(reply).length > 0 &&
              dataOf(reply).every(({ instance_id }) => instance_id !== narrowerScope.excludedInstance),
          ],
        ]);
      })),
      ...(await dimensions(seen, () => {
        const context = ownerContext();
        return matrix(family, seen, context, [
          [
            "exact filter",
            { ...context, query: { "filter[title]": cast.titles.sharedFirst } },
            (reply) => dataOf(reply).some(({ id }) => id === cast.records.shared),
          ],
          [
            "range filter",
            { ...context, query: { "filter[created_at][gte]": "2026-01-01T00:00:00Z" } },
            (reply) => dataOf(reply).some(({ id }) => id === cast.records.shared),
          ],
        ]);
      })),
      ...(await dimensions(seen, () => {
        const context = ownerContext();
        const { equivalentView } = authority();
        const publishedView = needed(
          ownerQuery().view,
          reason.fixture("owner-query-view-fixture", "The target supplies no published owner view.")
        );
        const view = { ...context, query: { view: publishedView } };
        return matrix(family, seen, view, [["view identity", { ...view, query: { view: equivalentView } }]]);
      })),
      ...(await dimensions(seen, async () => {
        const context = ownerContext();
        const { expansion, write } = expansionInputs();
        await write({
          kind: "upsert",
          stream: expansion.stream,
          instanceId: cast.instances.first,
          id: "cursor-parent-control",
          data: { id: "cursor-parent-control", label: "Second expansion parent" },
        });
        const expanded = {
          ...context,
          stream: expansion.stream,
          query: { "expand[]": expansion.many, [`expand_limit[${expansion.many}]`]: "1" },
        };
        const onlyExpansion = { ...expanded, query: { "expand[]": expansion.many } };
        return [
          ...(await matrix(family, seen, onlyExpansion, [["expand[]", { ...context, stream: expansion.stream }]])),
          ...(await matrix(family, seen, expanded, [
            ["expand_limit", { ...expanded, query: { ...expanded.query, [`expand_limit[${expansion.many}]`]: "2" } }],
          ])),
        ];
      })),
      ...(await dimensions(seen, async () => {
        const sync = { ...ownerContext(), query: { changes_since: "beginning" } };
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
        return matrix(family, seen, sync, [
          ["changes_since token", { ...sync, query: { changes_since: prior } }],
          ["changes_since presence", { stream: sync.stream, token: sync.token }],
        ]);
      })),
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
