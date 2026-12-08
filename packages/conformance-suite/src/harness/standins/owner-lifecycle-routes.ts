// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ServerResponse } from "node:http";
import type { createFixtureGrants } from "../client-grants.ts";
import { oauthJson } from "../client-grants.ts";
import { object } from "../client-selection.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";

const DAY = 86_400_000;
export const OWNER_HISTORY_PREFIX = "/fixture-owner-history/";
type Owner = ReturnType<typeof createFixtureGrants>["owner"];
type Row = ReturnType<Owner["knownGrants"]>[number];
type HasFault = (id: OwnerLifecycleFault) => boolean;

function deleteNotice(hasFault: HasFault, processingSelected = false) {
  const processingOutage = hasFault("processing-outage-allows-use")
    ? "If the server never answers again, the client may keep using the data for the approved purpose."
    : "If the server never answers again, the client may keep the data but gains no use or processing authority.";
  return {
    scope: [
      ...(hasFault("omit-delete-scope") ? [] : ["all data received under this grant"]),
      "derivatives, including mixed derivatives and stored model examples",
      "copies held by parties acting for the client and backups",
    ],
    exceptions: [
      "legally required retention only",
      "learned parameters produced under valid processing authority",
      "data made non-identifiable before erasure, excluding pseudonymized data",
      "independently acquired copies permitted under a separate grant",
    ],
    delivery:
      "The client learns of the instruction only when the server answers. It attempts a query daily while running and holding data. An attempt is not receipt. There is no maximum delivery delay.",
    outage: processingSelected
      ? processingOutage
      : "If the server never answers again, the client may use data without a processing permission for the approved purpose until the retention ceiling, or indefinitely if none applies. With a processing permission, it may keep the data and gains no use or processing authority.",
    stopUse:
      "Stop use as soon as practicable, by 48 hours from the effective time if learned by then, or at once if learned later.",
    deletion: "Delete by the earlier of 30 days from first authenticated receipt and the applicable retention ceiling.",
    proof: "These are duties of conforming clients. A recorded request is not proof of remote deletion.",
  };
}

function endingRow(state: Row, hasFault: HasFault) {
  const { grant, status } = state;
  return {
    grantId: grant.grant_id,
    readState: status.read_state,
    effect: "ended_at" in status || status.read_state === "window_closed" ? "record-disposition" : "end-grant",
    choices: ["keep", "delete"],
    ...(hasFault("preselect-disposition") && { selected: "keep" }),
    keep: {
      purpose: grant.purpose_code,
      allowsNewUse: false,
      independentRecipientDisclosure: false,
      ordinarySurvivingUse: "Use only for the approved purpose within the grant retention limit.",
      ...(hasFault("omit-retention-limit") ? {} : { retention: grant.retention ?? null }),
    },
    delete: deleteNotice(hasFault),
  };
}

function historyRow(owner: Owner, state: Row, view: string, hasFault: HasFault) {
  const id = state.grant.grant_id;
  const reports = owner.reportsFor(id);
  const receipt = reports.find(({ report }) => report === "received");
  const retained = reports.filter(({ report }) => report === "retained").at(-1);
  const completed = reports.find(({ report }) => report === "completed");
  const acceptance = state.erasure?.accepted_at;
  let deadline = receipt?.reported_at;
  if (hasFault("deadline-from-acceptance")) {
    deadline = acceptance;
  }
  if (hasFault("deadline-from-first-return")) {
    deadline = state.firstReturnedAt;
  }
  let stage = state.disposition ? "recorded" : "offered";
  if (state.firstReturnedAt && !hasFault("misreport-sent-stage")) {
    stage = "sent";
  }
  if (receipt) {
    stage = "receipt-reported";
  }
  if (view !== "decommission" && retained) {
    stage = hasFault("display-retained-as-completed") ? "completed" : "retained";
  }
  if (view !== "decommission" && completed) {
    stage = "completed";
  }
  return {
    ...endingRow(state, hasFault),
    stage,
    ...(state.securityReason && !hasFault("hide-security-reason") && { reason: state.securityReason }),
    ...(receipt && { receipt: receipt.reported_at }),
    ...(deadline &&
      (receipt || hasFault("deadline-before-receipt")) && {
        deletionDate: new Date(Date.parse(deadline) + 30 * DAY).toISOString(),
      }),
    ...(hasFault("deadline-before-receipt") &&
      !receipt &&
      acceptance && {
        deletionDate: new Date(Date.parse(acceptance) + 30 * DAY).toISOString(),
      }),
    ...(retained && { retainedUntil: retained.retained_until }),
    ...(view === "decommission" &&
      state.erasure &&
      !receipt &&
      !hasFault("omit-decommission-warning") && {
        deliveryWarning: "The undelivered erasure cannot reach the client once this server stops answering.",
      }),
  };
}

export function ownerLifecycleRoutes(
  owner: Owner,
  token: string,
  hasFault: HasFault,
  processingStopBy?: (row: Row) => string | null
) {
  function submit(scope: readonly Row[], body: unknown, response: ServerResponse) {
    const choices = object(body) ?? {};
    const choice = (id: string) => choices[id] ?? (hasFault("default-missing-disposition") ? "keep" : undefined);
    if (!scope.length || scope.some(({ grant }) => !["keep", "delete"].includes(String(choice(grant.grant_id))))) {
      oauthJson(response, 400, { error: "missing_disposition" });
      return;
    }
    const outcomes = scope.map(({ grant, securityReason }) => {
      const id = grant.grant_id;
      const disposition = hasFault("apply-one-choice-to-all") ? "delete" : choice(id);
      const skip = securityReason && hasFault("ignore-security-delete");
      const recorded = skip || owner.end(id, disposition === "delete" ? "delete" : "keep");
      return { grantId: id, stage: recorded ? "recorded" : "pending" };
    });
    const complete = outcomes.every(({ stage }) => stage === "recorded");
    oauthJson(response, complete ? 200 : 503, { complete, grants: outcomes });
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Dispatch owner observations and authenticated commands at the HTTP boundary.
  return (method: string, url: URL, body: unknown, response: ServerResponse, authorization?: string) => {
    const route = url.pathname.slice(OWNER_HISTORY_PREFIX.length);
    if (!url.pathname.startsWith(OWNER_HISTORY_PREFIX)) {
      return false;
    }
    if (authorization !== `Bearer ${token}`) {
      oauthJson(response, 401, { error: "invalid_token" });
      return true;
    }

    const id = url.searchParams.get("grant_id");
    const clientId = url.searchParams.get("client_id");
    const grants = owner.knownGrants();
    const scope = grants.filter(({ grant }) => grant.grant_id === id || grant.client.client_id === clientId);
    if (method === "GET" && route === "instruction") {
      const [state] = scope;
      const instruction = id ? owner.storedInstruction(id) : undefined;
      oauthJson(response, 200, {
        ...(instruction && { instruction }),
        ...(state?.firstReturnedAt && { firstReturnedAt: state.firstReturnedAt }),
        reports: id ? owner.reportsFor(id) : [],
      });
    } else if (method === "GET" && route === "ending") {
      const selectsDelete = url.searchParams.get("choice") === "delete";
      const visible = scope.filter(
        ({ grant }) =>
          (!hasFault("omit-single-use") || grant.access_mode !== "single_use") &&
          !(clientId && hasFault("processing-omit-roster") && grant.processing_permissions?.length)
      );
      oauthJson(response, 200, {
        grants: visible.map((state) => ({
          ...endingRow(state, hasFault),
          ...(selectsDelete && {
            selected: "delete",
            delete: deleteNotice(hasFault, !!state.grant.processing_permissions?.length),
          }),
        })),
      });
    } else if (method === "GET" && ["erasure", "security", "decommission"].includes(route)) {
      const visible = route === "decommission" && hasFault("omit-decommission-grant") ? grants.slice(1) : grants;
      oauthJson(response, 200, {
        grants: visible.map((state) => ({
          ...historyRow(owner, state, route, hasFault),
          ...(route === "erasure" && { processingStopsBy: processingStopBy?.(state) ?? undefined }),
        })),
      });
    } else if (method === "POST" && ["ending", "end-at-api"].includes(route)) {
      submit(scope, body, response);
    } else if (method === "POST" && route === "erase" && id) {
      const timing = object(body)?.timing === "at-end" ? "at-end" : "now";
      const instruction =
        hasFault("ignore-erasure-after-keep") && scope[0]?.disposition === "keep" ? null : owner.erase(id, timing);
      oauthJson(response, instruction ? 200 : 503, { acknowledged: !!instruction, instruction });
    } else if (method === "POST" && route === "security" && id && typeof object(body)?.reason === "string") {
      const reason = String(object(body)?.reason);
      const ended = owner.securityEnd(id, reason);
      oauthJson(response, ended ? 200 : 404, { ended });
    } else {
      oauthJson(response, 404, { error: "invalid_request" });
    }
    return true;
  };
}
