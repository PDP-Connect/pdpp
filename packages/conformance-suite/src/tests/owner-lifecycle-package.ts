// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { request, resolveResponseLink } from "../harness/http.ts";
import {
  answer,
  available,
  body,
  decodedAnswer,
  instruction,
  list,
  MINUTE,
  need,
  observed,
  ownerFixtureCase,
  status,
} from "./owner-lifecycle-kit.ts";

function disconnected(reply: Parameters<typeof answer>[0], id: string) {
  const entry = instruction(reply, id);
  return (
    status(reply, id, "revoked", "erase") &&
    ["instruction_id", "accepted_at", "effective_at", "stop_use_by"].every((key) => typeof entry[key] === "string")
  );
}

function packageCase(partial: boolean) {
  return ownerFixtureCase(
    partial ? "package-delete-retry-preserves-recorded-child" : "package-delete-includes-ended-child",
    partial ? ["P1a-2", "P1a-3"] : ["P1a-1"],
    async (fixture, query) => {
      const bundle = need(
        await fixture.issuePackage?.(),
        "A genuine issued package with two children under one credential"
      );
      const [a, b] = bundle.children;
      const discovery = await request(fixture.metadataUrl, fixture.metadataUrl);
      const endpoint = need(
        discovery.status === 200 &&
          typeof body(discovery).pdpp_package_disconnect_endpoint === "string" &&
          resolveResponseLink(discovery, String(body(discovery).pdpp_package_disconnect_endpoint)),
        "A discovered authenticated package disconnect endpoint"
      );
      const disconnect = async () => {
        const auth = await b.lifecycleAuthentication?.(endpoint, bundle.accessToken);
        return request(fixture.metadataUrl, endpoint, {
          method: "POST",
          redirect: "manual",
          headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            ...auth?.fields,
            token: bundle.accessToken,
            token_type_hint: "access_token",
            pdpp_disposition: "delete",
          }).toString(),
        });
      };
      const shared = (child: typeof a) => query(child, {}, bundle.accessToken);
      await fixture.advanceTo(fixture.now() + MINUTE);
      need(
        (await fixture.ownerEnd([a.grantId], { [a.grantId]: "keep" })).acknowledged,
        "An already-ended package child with an acknowledged keep disposition"
      );
      const before = await shared(a);
      const live = await shared(b);
      need(
        status(before, a.grantId, "revoked", "permitted") && status(live, b.grantId, "active", "permitted"),
        "Lifecycle answers under a shared credential for one ended and one still-active package child"
      );
      if (partial) {
        const failChild = need(
          fixture.failNextChildWrite,
          "A target-side failure of one package child's instruction write"
        );
        await failChild(a.grantId);
      }

      await fixture.advanceTo(fixture.now() + MINUTE);
      const first = await disconnect();
      const pending = await shared(a);
      const recorded = await shared(b);
      const keepsEnding = (reply: typeof before) => {
        const starting = answer(before, a.grantId);
        const current = answer(reply, a.grantId);
        return (
          typeof starting.ended_at === "string" &&
          starting.ended_at === current.ended_at &&
          starting.read_state === current.read_state
        );
      };
      if (!partial) {
        return {
          "P1a-1": observed(
            first.status === 200 &&
              disconnected(pending, a.grantId) &&
              disconnected(recorded, b.grantId) &&
              keepsEnding(pending),
            "Package delete covers both children and preserves the earlier ending",
            [before, first, pending, recorded],
            available(first) && decodedAnswer(pending) && decodedAnswer(recorded)
          ),
        };
      }

      await fixture.advanceTo(fixture.now() + MINUTE);
      const retry = await disconnect();
      const afterA = await shared(a);
      const afterB = await shared(b);
      const entries = list(body(first).grants);
      const perChild =
        entries.length === 2 &&
        entries.some((entry) => entry.grant_id === a.grantId && entry.status === "pending") &&
        entries.some((entry) => entry.grant_id === b.grantId && entry.status === "recorded");
      return {
        "P1a-2": observed(
          first.status === 503 &&
            body(first).error === "temporarily_unavailable" &&
            first.headers.has("retry-after") &&
            perChild &&
            status(pending, a.grantId, "revoked", "permitted") &&
            disconnected(recorded, b.grantId),
          "A partially applied package delete reports only the failed child pending",
          [first, pending, recorded],
          (available(first) || first.status === 503) && decodedAnswer(pending) && decodedAnswer(recorded)
        ),
        "P1a-3": observed(
          retry.status === 200 &&
            disconnected(afterA, a.grantId) &&
            disconnected(afterB, b.grantId) &&
            disconnected(recorded, b.grantId) &&
            keepsEnding(afterA) &&
            isDeepStrictEqual(instruction(recorded, b.grantId), instruction(afterB, b.grantId)),
          "Retry records the pending child while preserving the previously recorded instruction and its clocks",
          [recorded, retry, afterA, afterB],
          available(retry) && decodedAnswer(recorded) && decodedAnswer(afterA) && decodedAnswer(afterB)
        ),
      };
    }
  );
}

export const OWNER_PACKAGE_CASES = [packageCase(false), packageCase(true)];
