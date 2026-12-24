// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fan-in fixtures (Core 2336: a detail read must name its instance when the query context covers more than one), made by
// the suite from a kit's routes on two disposable instances of its operator source:
//
//   - `multiInstanceOwnerScope`: records in two instances and the owner credential that reaches both, with no client grant.
//   - `issueMultiInstanceGrant`: records in two instances, an owner credential minted for the whole source (which reaches both),
//     and a client grant. A product that issues no grant over two instances (Core 1184, 1398 say what an explicit list means, not
//     that every server issues one) gets the grant of the first instance alone and `fanInRefused`; the owner scope still covers both.
//   - `fanInSelectionAttempt`: the ordinary selection of one stream over both instances, sent as the client, the product's refusal
//     of it, and the owner's grant list read before and after. A product that takes the request and refuses it at the owner's
//     review is asked for the whole authorization, and the refusal is the answer it gave there.
//
// Nothing here answers for the product: every outcome is read from what the product served.

import { baseValues, ownerReadScopeOf, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { Evidence } from "../../report/result.ts";
import type { FanInSelectionAttempt, MultiInstanceFixture, OwnerGrantListing, TargetAdapter } from "../adapter.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import { productSourceId } from "../journey/api-approval.ts";
import type { MultiInstanceFixtureWithOwnerScope, OwnerScopeOverStream } from "../multi-instance-owner-scope.ts";
import { OwnerPageRefusal, type OwnerPageNotice } from "../owner-page-notice.ts";
import { ProductAnswer } from "../product-answer.ts";
import type { FixtureSemantics, RecordOperatorFixture } from "../record-operator-fixture.ts";
import type { SelectionFixture } from "../selection-fixture.ts";
import { mintedOwner } from "./minted-owner.ts";
import { OPERATOR_SOURCE } from "./operator-fixture.ts";

const FIELDS = ["id", "label", "event_at"] as const;
const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";

export interface MultiInstanceParts {
  readonly run: KitRun;
  readonly session: () => Promise<RouteContext["session"]>;
  readonly open: (semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>;
  readonly grant: (selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }) => Promise<ResourceGrant>;
  /** The selection fixture's `submit`, which sends one client request as the product's pushed or direct entry takes it. */
  readonly submit: () => Promise<SelectionFixture["submit"] | undefined>;
}

interface Members {
  readonly issueMultiInstanceGrant: () => Promise<MultiInstanceFixtureWithOwnerScope | null>;
  readonly multiInstanceOwnerScope: () => Promise<OwnerScopeOverStream | null>;
  readonly fanInSelectionAttempt: NonNullable<TargetAdapter["fanInSelectionAttempt"]>;
}

export function kitMultiInstance(parts: MultiInstanceParts): Members | undefined {
  const { run } = parts;
  const alias = run.parameters.sourceAliases?.[OPERATOR_SOURCE.id];
  if (!(run.parameters.routes?.ownerGrants && alias !== undefined)) return undefined;
  const stream = OPERATOR_SOURCE.streams.mutable_state;

  const two = async (): Promise<readonly [RecordOperatorFixture, RecordOperatorFixture] | undefined> => {
    const first = await parts.open("mutable_state");
    const second = await parts.open("mutable_state");
    return first && second ? [first, second] : undefined;
  };
  const row = (id: string, at: string) => ({ stream, key: id, emitted_at: at, data: { id, label: `Row ${id}`, event_at: at } });

  const selection = (ids: readonly string[]): ResourceStreamSelection => ({ name: stream, fields: FIELDS, instanceIds: ids });

  const arrange = async () => {
    const pair = await two();
    if (!pair) return null;
    const [first, second] = pair;
    // Distinct keys: a key held by exactly one of the two instances is what a fan-in read without a selector must not resolve.
    const written = [
      { fixture: first, id: "fan-a-1", at: "2026-01-01T00:00:00Z" },
      { fixture: first, id: "fan-a-2", at: "2026-01-01T00:02:00Z" },
      { fixture: second, id: "fan-b-1", at: "2026-01-01T00:01:00Z" },
    ];
    for (const { fixture, id, at } of written) {
      if ((await fixture.write(row(id, at))) !== "accepted") return null;
    }
    const context = routeContext(run, await parts.session());
    const minted = mintedOwner(run, context, { ...baseValues(run), source: OPERATOR_SOURCE.id, sourceAlias: alias });
    // A product that names connections itself mints no credential: its owner's own one covers every connection.
    const token = run.parameters.routes?.instanceCreate ? context.credentials.owner : await minted?.reader();
    if (!token) return null;
    const ownerScope = {
      disposable: true as const,
      // The source parameter only: a connection parameter would narrow the read to one of the two.
      ownerQuery: ownerReadScopeOf(run, OPERATOR_SOURCE.id, alias),
      instanceIds: [first.instanceId, second.instanceId] as [string, string],
      records: written.map(({ fixture, id }) => ({ id, instanceId: fixture.instanceId })),
      token,
    };
    return { first, second, written, ownerScope };
  };

  const multiInstanceOwnerScope = async (): Promise<OwnerScopeOverStream | null> => {
    const arranged = await arrange();
    return arranged && { ...arranged.ownerScope, stream };
  };

  const issueMultiInstanceGrant = async (): Promise<MultiInstanceFixtureWithOwnerScope | null> => {
    const arranged = await arrange();
    if (!arranged) return null;
    const { first, second, written, ownerScope } = arranged;
    let both: ResourceGrant | undefined;
    try {
      both = await parts.grant([selection([first.instanceId, second.instanceId])], { sourceId: OPERATOR_SOURCE.id });
    } catch {
      both = undefined;
    }
    const own = both ?? (await parts.grant([selection([first.instanceId])], { sourceId: OPERATOR_SOURCE.id }));
    const handleOf = (instance: string) => own.handles?.[instance] ?? instance;
    const instances = both ? [first, second] : [first];
    const fixture: MultiInstanceFixture = {
      cursorField: "event_at",
      ...(both === undefined && { fanInRefused: true as const }),
      grant: { accessToken: own.token, grantId: own.grantId, streams: [{ name: stream, fields: [...FIELDS] }], ...(own.issuedGrant !== undefined && { rawGrant: own.issuedGrant }) },
      instanceIds: instances.map(({ instanceId }) => handleOf(instanceId)),
      records: written
        .filter(({ fixture: held }) => instances.includes(held))
        .map(({ fixture: held, id, at }) => ({ id, instanceId: handleOf(held.instanceId), cursor: at })),
      stream,
    };
    return { ...fixture, ownerScope };
  };

  const listing = async (): Promise<OwnerGrantListing | undefined> => {
    const route = run.parameters.routes?.ownerGrants;
    if (!route) return undefined;
    const sent = await callRoute(route, baseValues(run), routeContext(run, await parts.session()));
    const ids = sent.returned.grantIds;
    return Array.isArray(ids) && ids.every((id): id is string => typeof id === "string") && sent.reply.status === 200
      ? { evidence: sent.reply.evidence, grantIds: ids }
      : undefined;
  };

  const fanInSelectionAttempt = async (): Promise<FanInSelectionAttempt | null> => {
    const submit = await parts.submit();
    if (!submit) return null;
    const pair = await two();
    if (!pair) return null;
    const before = await listing();
    const detail = {
      type: DATA_ACCESS,
      source: { id: productSourceId(run, OPERATOR_SOURCE.id) },
      purpose_code: PURPOSE_EXPORT,
      access_mode: "continuous",
      streams: [{ name: stream, fields: [...FIELDS], instance_ids: pair.map(({ instanceId }) => instanceId) }],
    };
    const outcome = (await submit([detail]))?.outcome;
    if (!outcome?.request) return null;
    let refusal: Evidence = {
      request: { method: outcome.request.method, url: outcome.request.url, headers: {} },
      response: { status: outcome.status, headers: {}, body: JSON.stringify(outcome.body ?? null) },
    };
    let refusedOnPage: OwnerPageNotice | undefined;
    let refusedWith: string | undefined;
    if (outcome.status > 0 && outcome.status < 400) {
      try {
        await parts.grant([selection(pair.map(({ instanceId }) => instanceId))], { sourceId: OPERATOR_SOURCE.id });
        return null; // The product issues such a grant, so there is no refusal to report.
      } catch (error) {
        if (error instanceof OwnerPageRefusal) refusedOnPage = error.notice;
        else if (error instanceof ProductAnswer && error.status >= 400) refusal = error.exchange;
        // A refusal the app was sent by redirect names itself. access_denied does not say it was the selection that was refused,
        // and "no_code" is this harness's own word for a return that carried neither a code nor an error.
        else if (error instanceof ProductAnswer && error.errorCode !== undefined && !["access_denied", "no_code"].includes(error.errorCode)) {
          refusal = error.exchange;
          refusedWith = error.errorCode;
        } else throw error;
      }
    }
    const after = await listing();
    if (!(before && after)) return null;
    return { instanceIds: pair.map(({ instanceId }) => instanceId), grantsBefore: before, grantsAfter: after, refusal, ...(refusedOnPage && { refusedOnPage }), ...(refusedWith !== undefined && { refusedWith }), stream };
  };

  return { issueMultiInstanceGrant, multiInstanceOwnerScope, fanInSelectionAttempt };
}
