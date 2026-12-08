// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ServerResponse } from "node:http";
import type { FixtureResourceObserver } from "../client-resources.ts";
import { FixtureRecordReadFailed, rejectBearer, resourceError } from "../client-resources.ts";
import type { ResourceFailureFault, ResourceFailureKind, ResourceFailureTrace } from "../families/resources.ts";
import { MIXED_EXISTING_FIELD, MIXED_INVENTED_FIELD } from "../families/resources.ts";

export const VALUE_AND_UNIT = { value: "fixture_amount", context: "fixture_unit" } as const;

interface Read {
  expired: boolean;
  recordLookups: number;
  reports: { readonly stream: string; readonly id: string; readonly field: string }[];
  schemaLookups: number;
  storageFault: boolean;
  unsupportedShape: boolean;
  withheldRequiredContext: boolean;
}

/** The disposable observer records the storage/diagnostic decision before the HTTP error is encoded. */
export function failureControls(kind: ResourceFailureKind | undefined, fault: ResourceFailureFault | undefined) {
  const traces = new Map<string, ResourceFailureTrace>();
  const persisted = new Map<string, unknown>();
  let failLookup = false;
  let read: Read | undefined;
  const diagnostics: Read["reports"] = [];
  const observer: FixtureResourceObserver = {
    lookup(lookupKind) {
      if (!read) {
        return;
      }
      if (lookupKind === "schema") {
        read.schemaLookups += 1;
      } else {
        read.recordLookups += 1;
        if (failLookup) {
          failLookup = false;
          read.storageFault = true;
          throw new FixtureRecordReadFailed("The disposable record store failed a lookup.");
        }
      }
    },
    invalidTime(row, field) {
      if (kind === "invalid-stored-time" && fault !== "7.10-3") {
        diagnostics.push({ stream: row.stream, id: row.id, field });
      }
    },
    earlyLookup(fields) {
      if (fault === "8.L2420b" && fields.includes(MIXED_EXISTING_FIELD) && fields.includes(MIXED_INVENTED_FIELD)) {
        return "record";
      }
      return fault === "RS-32b" && fields.length === 1 ? "schema" : undefined;
    },
    expiredCheckpoint() {
      if (read) {
        read.expired = true;
      }
    },
    projectionNeedsContext(fields, records) {
      return (
        kind === "unsafe-projection" &&
        fields.includes(VALUE_AND_UNIT.value) &&
        !fields.includes(VALUE_AND_UNIT.context) &&
        records.some(
          ({ data }) =>
            typeof data[VALUE_AND_UNIT.value] === "number" && typeof data[VALUE_AND_UNIT.context] === "string"
        )
      );
    },
    unsafeProjection() {
      if (read) {
        read.withheldRequiredContext = true;
      }
    },
    errorType(code) {
      const wrong =
        (code === "cursor_expired" && fault === "8.L2430a") ||
        (code === "disclosure_unavailable" && fault === "8.L2427a");
      return wrong ? "invalid_request_error" : undefined;
    },
  };

  function capture(current: Read): ResourceFailureTrace | undefined {
    switch (kind) {
      case "legacy-authorization":
        return { kind, unsupportedShape: current.unsupportedShape };
      case "field-lookup":
        return { kind, schemaLookups: current.schemaLookups, recordLookups: current.recordLookups };
      case "unsafe-projection":
        return { kind, withheldRequiredContext: current.withheldRequiredContext };
      case "expired-checkpoint":
        return { kind, expired: current.expired };
      case "internal-fault":
        return { kind, storageFault: current.storageFault };
      case "invalid-stored-time":
        return { kind, reports: current.reports };
      default:
        return undefined;
    }
  }

  return {
    observer,
    installLegacyAuthorization: (token: string) => persisted.set(token, { grants_by_application: [] }),
    failNextRecordLookup: () => {
      failLookup = true;
    },
    traceFor: (requestId: string) => traces.get(requestId) ?? null,
    serve(token: string, origin: string, response: ServerResponse, serve: () => void) {
      const current: Read = {
        schemaLookups: 0,
        recordLookups: 0,
        unsupportedShape: false,
        storageFault: false,
        reports: [],
        expired: false,
        withheldRequiredContext: false,
      };
      const offset = diagnostics.length;
      read = current;
      try {
        const state = persisted.get(token);
        if (state && !(typeof state === "object" && "grant" in state)) {
          current.unsupportedShape = true;
          rejectBearer(
            token,
            origin,
            response,
            fault === "8.L2419a" ? undefined : "authorization_state.unsupported_legacy_shape"
          );
        } else {
          serve();
        }
      } catch (error) {
        if (!(error instanceof FixtureRecordReadFailed)) {
          throw error;
        }
        resourceError(
          response,
          500,
          "api_error",
          undefined,
          "The record store could not complete the read.",
          fault === "8.L2432a" ? "invalid_request_error" : undefined
        );
      } finally {
        read = undefined;
        current.reports = diagnostics.splice(offset);
        const requestId = response.getHeader("Request-Id");
        const trace = capture(current);
        if (typeof requestId === "string" && trace) {
          traces.set(requestId, trace);
        }
      }
    },
  };
}
