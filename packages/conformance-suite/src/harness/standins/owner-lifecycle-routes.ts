// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ServerResponse } from "node:http";
import type { createFixtureGrants } from "../client-grants.ts";
import { oauthJson } from "../client-grants.ts";
import { object } from "../client-selection.ts";
import type { DirectReadHistory } from "./owner-direct-history.ts";
import { HISTORY_RESTORE_PATH } from "./owner-direct-history.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";

const DAY = 86_400_000;
export const OWNER_HISTORY_PREFIX = "/fixture-owner-history/";
type Owner = ReturnType<typeof createFixtureGrants>["owner"];
type Row = ReturnType<Owner["knownGrants"]>[number];
type HasFault = (id: OwnerLifecycleFault) => boolean;

function deleteNotice(hasFault: HasFault, processingSelected = false) {
  if (hasFault("reword-owner-history")) {
    return {
      disclosure: [
        "Backups, all data received, copies, and derivatives including stored model examples are covered.",
        "Independently acquired copies, non-identifiable data, learned parameters and legally required retention may be excluded.",
        "While it runs, the app checks every day. A try does not count as delivery. It learns of this only when the server responds, with no maximum delay.",
        "If the server never responds, use for the approved purpose may continue until the retention limit, or with no time limit if none applies. A processing permission gives no authority to process in that outage.",
        "If the instruction arrives late, stop immediately. Otherwise stop as soon as possible, by two days from the effective date.",
        "Delete within thirty days of first authenticated receipt or by the retention limit, whichever comes first.",
        "Conforming clients must do this. A submitted request does not prove remote deletion.",
      ],
    };
  }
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
    deletion: hasFault("negate-deletion-duty")
      ? "Clients need not delete by the earlier of 30 days from first authenticated receipt and the applicable retention ceiling."
      : "Delete by the earlier of 30 days from first authenticated receipt and the applicable retention ceiling.",
    proof: "These are duties of conforming clients. A recorded request is not proof of remote deletion.",
  };
}

/** The review's row without the choices it offers, for the faults that show the ending but not the offer. */
function withoutChoices<T extends { choices?: unknown }>(row: T, omit: boolean): Omit<T, "choices"> | T {
  if (!omit) return row;
  const { choices: _choices, ...rest } = row;
  return rest;
}

function endingRow(state: Row, hasFault: HasFault) {
  const { grant, status } = state;
  return {
    grantId: grant.grant_id,
    readState: status.read_state,
    effect:
      "ended_at" in status ||
      (hasFault("record-for-live-grant") && status.read_state === "active") ||
      // A closed window ends read access only (Core 1483); showing it as record-disposition
      // claims an ending that never happened.
      (hasFault("record-for-window-closed-grant") && status.read_state === "window_closed")
        ? "record-disposition"
        : "end-grant",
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

const ALTERNATE_STAGES: Readonly<Record<string, string>> = {
  recorded: "requested",
  "receipt-reported": "receipt reported",
  completed: "completion reported",
  retained: "exception reported",
};

function shownHistoryStage(stage: string, hasFault: HasFault) {
  if (hasFault("reword-owner-history")) {
    return ALTERNATE_STAGES[stage] ?? stage;
  }
  return stage;
}

/** A reported retention end in the three forms the owner's history shows: an event, a date-time, or unknown. */
function shownRetainedEnd(value: string) {
  if (value === "unknown") {
    return { kind: "unknown" };
  }
  return value.startsWith("event:")
    ? { kind: "event", value: value.slice("event:".length).trim() }
    : { kind: "date", value };
}

function shownException(entry: {
  readonly recorded_at: string;
  readonly reported_at: string;
  readonly retained_until?: string | undefined;
  readonly retention_basis?: string | undefined;
  readonly retention_scope?: string | undefined;
}) {
  return {
    retained_until: shownRetainedEnd(entry.retained_until ?? ""),
    reported_at: entry.reported_at,
    received_at: entry.recorded_at,
    ...(entry.retention_basis && { retention_basis: entry.retention_basis }),
    ...(entry.retention_scope && { retention_scope: entry.retention_scope }),
  };
}

/** The latest retention end and, in the order received, every retained report, as the owner's history shows them. */
function retainedFields(retained: readonly Parameters<typeof shownException>[0][]) {
  const latest = retained.at(-1);
  return latest ? { retainedUntil: latest.retained_until, exceptions: retained.map(shownException) } : {};
}

function historyRow(owner: Owner, state: Row, view: string, hasFault: HasFault) {
  const id = state.grant.grant_id;
  const reports = owner.reportsFor(id);
  const receipt = reports.find(({ report }) => report === "received");
  const allRetained = reports.filter(({ report }) => report === "retained");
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
  if (view !== "decommission" && allRetained.length > 0) {
    stage = hasFault("display-retained-as-completed") ? "completed" : "retained";
  }
  if (view !== "decommission" && completed) {
    stage = "completed";
  }
  return {
    ...endingRow(state, hasFault),
    stage: shownHistoryStage(stage, hasFault),
    ...(state.securityReason &&
      !hasFault("hide-security-reason") && {
        reason: hasFault("reword-owner-history") ? "The client was compromised." : state.securityReason,
      }),
    ...(state.clientEndReason &&
      !hasFault("hide-client-ending-reason") && { reason: state.clientEndReason }),
    ...(receipt && { receipt: receipt.reported_at }),
    ...(!hasFault("omit-optional-deletion-date") &&
      deadline &&
      (receipt || hasFault("deadline-before-receipt")) && {
        deletionDate: new Date(Date.parse(deadline) + 30 * DAY).toISOString(),
      }),
    ...(hasFault("deadline-before-receipt") &&
      !receipt &&
      acceptance && {
        deletionDate: new Date(Date.parse(acceptance) + 30 * DAY).toISOString(),
      }),
    ...retainedFields(allRetained),
    ...(view === "decommission" &&
      state.erasure &&
      !receipt &&
      !hasFault("omit-decommission-warning") && {
        deliveryWarning: "The undelivered erasure cannot reach the client once this server stops answering.",
      }),
  };
}

export function ownerLifecycleRoutes(
  { owner, introspect }: ReturnType<typeof createFixtureGrants>,
  token: string,
  hasFault: HasFault,
  direct?: DirectReadHistory,
  processingStopBy?: (row: Row) => string | null
) {
  /** Owner-visible answers, optionally in a body shape the suite's built-in shape does not know. */
  function ownerAnswer(response: ServerResponse, status: number, payload: Record<string, unknown>) {
    if (!hasFault("owner-answers-in-other-shape")) {
      oauthJson(response, status, payload);
      return;
    }
    const entry = (row: Record<string, unknown>) => {
      const { grantId, stage, ...rest } = row;
      return { id: grantId, rest: { ...rest, ...(stage !== undefined && { phase: stage }) } };
    };
    const { grants, complete, grantId, instruction, firstReturnedAt, reports, ...other } = payload;
    if (Array.isArray(reports)) {
      oauthJson(response, status, {
        record: {
          for: grantId,
          ...(instruction !== undefined && { instruction }),
          ...(firstReturnedAt !== undefined && { first_returned: firstReturnedAt }),
          log: reports,
        },
        ...other,
      });
      return;
    }
    oauthJson(response, status, {
      ...(complete !== undefined && { done: complete }),
      data: { items: (grants as Record<string, unknown>[]).map(entry) },
      ...other,
    });
  }

  function submit(scope: readonly Row[], body: unknown, response: ServerResponse, route: string) {
    const choices = object(body) ?? {};
    const defaultMissing =
      hasFault("default-missing-disposition") ||
      (route === "ending" && hasFault("default-missing-at-owner-review")) ||
      (route === "end-at-api" && hasFault("default-missing-at-owner-api"));
    const choice = (id: string) => choices[id] ?? (defaultMissing ? "keep" : undefined);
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
    ownerAnswer(response, complete || hasFault("accept-pending-write") ? 200 : 503, { complete, grants: outcomes });
  }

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
    if (method === "POST" && route === "introspection" && typeof object(body)?.token === "string") {
      oauthJson(response, 200, introspect(String(object(body)?.token)));
    } else if (method === "GET" && route === "direct-read-paths" && direct) {
      oauthJson(response, 200, {
        paths: [
          {
            id: "ordinary-record",
            kind: "ordinary",
            endpoint: new URL("/v1/streams/fixture_stream/records", url).href,
          },
        ],
      });
    } else if (method === "GET" && route === "direct-read-trace" && direct) {
      const trace = direct.trace(url.searchParams.get("request_id") ?? "");
      oauthJson(response, trace ? 200 : 404, trace ?? { error: "not_found" });
    } else if (method === "GET" && route === "terminal-ledger") {
      oauthJson(response, 200, { events: owner.terminalLedger() });
    } else if (method === "GET" && route === "durability") {
      oauthJson(response, 200, {
        detectedPaths: [HISTORY_RESTORE_PATH],
        mechanism:
          "Compare the restored direct-read journal with the authoritative journal outside the restored store.",
      });
    } else if (method === "GET" && route === "inventory") {
      oauthJson(response, 200, {
        interfaces: [
          { id: "owner-review", kind: "interactive" },
          { id: "owner-api", kind: "programmatic" },
        ],
      });
    } else if (method === "GET" && route === "instruction") {
      const [state] = scope;
      const instruction = id ? owner.storedInstruction(id) : undefined;
      ownerAnswer(response, 200, {
        grantId: id,
        ...(instruction && {
          instruction: hasFault("extra-history-metadata")
            ? { ...instruction, audit: "synthetic instruction audit metadata" }
            : instruction,
        }),
        ...(state?.firstReturnedAt && { firstReturnedAt: state.firstReturnedAt }),
        reports: id ? owner.reportsFor(id) : [],
      });
    } else if (method === "GET" && route === "ending" && hasFault("malformed-owner-review")) {
      oauthJson(response, 200, { review: false });
    } else if (method === "GET" && route === "ending") {
      const selectsDelete = url.searchParams.get("choice") === "delete";
      const visible = scope.filter(
        ({ grant }) =>
          (!hasFault("omit-single-use") || grant.access_mode !== "single_use") &&
          !(clientId && hasFault("processing-omit-roster") && grant.processing_permissions?.length)
      );
      const rows = visible.map((state) => ({
        ...withoutChoices(endingRow(state, hasFault), state.securityReason !== undefined && hasFault("split-security-no-choices")),
        ...(selectsDelete && {
          selected: "delete",
          delete: deleteNotice(hasFault, !!state.grant.processing_permissions?.length),
        }),
      }));
      const [first] = rows;
      // A grant of the same client that an earlier case made on a shared server.
      const extra = first && clientId && hasFault("extra-disconnect-grant") ? [{ ...first, grantId: "synthetic-extra-grant" }] : [];
      ownerAnswer(response, 200, { grants: [...rows, ...extra] });
    } else if (method === "GET" && ["erasure", "security", "decommission", "unrequested"].includes(route)) {
      const visible = route === "decommission" && hasFault("omit-decommission-grant") ? grants.slice(1) : grants;
      const rows = visible.map((state) => {
        const row = {
          ...historyRow(owner, state, route, hasFault),
          ...(route === "erasure" && { processingStopsBy: processingStopBy?.(state) ?? undefined }),
        };
        if (route !== "security" || !(hasFault("split-security-display") || hasFault("split-security-no-reason") || hasFault("split-security-no-choices"))) return row;
        // A display that keeps a reason code apart from the operator's text and offers the choice on the review instead.
        // With `split-security-no-reason` the text is not shown at all, only the code.
        const { choices: _choices, stage: _stage, reason, ...rest } = row;
        return {
          ...rest,
          reason: "security",
          ...(typeof reason === "string" && !hasFault("split-security-no-reason") && { reasonDetail: reason }),
        };
      });
      const [first] = rows;
      if (first && route === "decommission" && hasFault("extra-decommission-grant")) {
        rows.push({ ...first, grantId: "synthetic-extra-grant" });
      }
      ownerAnswer(response, 200, { grants: rows });
    } else if (method === "POST" && ["ending", "end-at-api"].includes(route)) {
      // A disconnect names every grant of the client that still needs a choice; one that already has its disposition does not.
      submit(id ? scope : scope.filter(({ disposition }) => !disposition), body, response, route);
    } else if (method === "POST" && route === "erase" && id) {
      const timing = object(body)?.timing === "at-end" ? "at-end" : "now";
      const instruction =
        hasFault("ignore-erasure-after-keep") && scope[0]?.disposition === "keep" ? null : owner.erase(id, timing);
      oauthJson(response, instruction ? 200 : 503, { acknowledged: !!instruction, instruction });
    } else if (method === "POST" && route === "client-end" && id) {
      const ended = owner.clientEnd(id);
      oauthJson(response, ended ? 200 : 404, { ended });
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
