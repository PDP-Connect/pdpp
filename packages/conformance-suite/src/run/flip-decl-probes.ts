// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's absence probes that take more than one request (contract section 7.1, package decl). Each one is a named
// procedure (`run/flip-decl-procedures.ts`) that sends its requests, composes the answers into one body, and leaves
// the judgment to the checks below. A check reads a member the procedure computed from what the product answered
// (a count, a flag); it never reads a value the procedure was told. Where the procedure cannot make the arrangement
// (no route, no member, no grant) the probe is `unsent` and the item's records stay not-run.
//
// One probe per item. Each is a request whose answer would differ if the product offered the feature the way Core
// describes, with controls that show the answer is a real reading:
//   multi-instance            a second instance of the source is written; the owner's list names one instance only
//   views                     a request by a view name the suite's own declaration publishes is refused
//   processing-permissions    the AS advertises none, and no request for the registered permission is accepted
//   provider-actions          no proof of capability absence from a generic data-token write
//   live-passthrough          a read of a source the product holds nothing of serves nothing
//   multi-grant-credentials   two grants for one client are two credentials
//   expansions                an owner read with a declared `expand` carries no expanded record
// `declaration-retrieval` is sent only when the kit names the requests that could carry a declaration pointer
// (`declarationPointerProbe`); without them it stays unsent.

import type { ProbeSpec } from "./absence-3.ts";

const base = { target: "rs", needs: "procedure" } as const;

export const PROCEDURE_PROBES: Readonly<Record<string, readonly ProbeSpec[]>> = {
  "declaration-retrieval": [
    {
      ...base,
      target: "as",
      credential: "owner",
      label: "a declaration named by URL is refused and never fetched",
      procedure: "declarationPointer",
      path: "the requests the kit names, each carrying an address the run listens on",
      checks: [
        { role: "control", kind: "member-equals", path: "listener_hears", value: true, why: "the listener heard the run's own connection" },
        { role: "absence", kind: "member-equals", path: "fetched", value: false, why: "nothing from the product connected" },
        { role: "absence", kind: "member-equals", path: "refused", value: true, why: "every request naming the address was refused" },
      ],
    },
  ],
  "separated-topology": [
    {
      ...base,
      label: "bound authorization and resource discovery identify the deployed topology",
      credential: "none",
      procedure: "checkedDiscoveryTopology",
      path: "the bound authorization and resource discovery documents",
      checks: [
        { role: "control", kind: "status", anyOf: [200], why: "both discovery documents were read" },
        { role: "control", kind: "member-present", path: "metadataSha256", why: "the suite recorded a bound discovery pair" },
        { role: "absence", kind: "member-equals", path: "topology", value: "co-located", why: "the two bound documents describe a co-located deployment" },
      ],
    },
  ],
  "multi-instance": [
    {
      ...base,
      label: "a second instance of the source, written to the product, is not served as a second instance",
      credential: "owner",
      procedure: "secondInstance",
      path: "the owner's list of the stream after a record was written for a second instance",
      checks: [
        { role: "control", kind: "status", anyOf: [200], why: "the owner's list answered 200" },
        { role: "control", kind: "member-nonempty-array", path: "data", why: "the list returned the suite's records" },
        { role: "control", kind: "member-present", path: "steps.ingest", why: "the write of the second instance's record was answered" },
        { role: "absence", kind: "member-equals", path: "instanceCount", value: 1, why: "the list names one instance handle only" },
      ],
    },
  ],
  views: [
    {
      ...base,
      target: "as",
      label: "a request by a view name the suite's declaration publishes is refused",
      credential: "none",
      procedure: "selectByView",
      path: "the selection request naming the declared view",
      checks: [
        { role: "control", kind: "status", anyOf: [200, 201, 202, 302, 303, 400, 422], why: "the request itself was answered" },
        { role: "control", kind: "member-equals", path: "control.accepted", value: true, why: "the same stream requested by its fields was accepted" },
        { role: "absence", kind: "status", anyOf: [400, 422], why: "the request by view name was refused" },
        { role: "absence", kind: "member-present", path: "error", why: "the refusal carries an error code" },
      ],
    },
  ],
  "processing-permissions": [
    {
      ...base,
      target: "as",
      label: "the AS advertises no processing permission and accepts no request for the registered one",
      credential: "none",
      procedure: "processingPermission",
      path: "the AS metadata and a selection request naming the registered permission",
      checks: [
        { role: "control", kind: "status", anyOf: [200], why: "the AS metadata answered 200" },
        { role: "control", kind: "member-present", path: "issuer", why: "the document names its issuer" },
        { role: "absence", kind: "member-absent-or-empty-array", path: "pdpp_processing_permissions_supported", why: "no processing permission is advertised" },
        { role: "absence", kind: "member-equals", path: "permissionAccepted", value: false, why: "no request naming the registered permission was accepted (`selection` says whether one was sent)" },
      ],
    },
  ],
  // A resource record write and a provider-permissioned action are different operations.
  // Refusing the former does not show whether an ordinary provider action exists.
  "live-passthrough": [
    {
      ...base,
      label: "a read of a source the product holds nothing of serves nothing",
      credential: "owner",
      procedure: "unheldSource",
      path: "the owner's list of the stream for a source never written to the product",
      checks: [
        { role: "control", kind: "status", anyOf: [200, 400, 404], why: "the read was answered as a read of an unknown source (no failure, no credential refusal)" },
        { role: "control", kind: "member-equals", path: "heldServed", value: true, why: "the same read for the seeded source served records" },
        { role: "absence", kind: "member-equals", path: "unheldServed", value: false, why: "the unheld source served no record" },
      ],
    },
  ],
  "multi-grant-credentials": [
    {
      ...base,
      label: "two grants for one client are two credentials",
      credential: "none",
      procedure: "twoGrants",
      path: "two grants issued to the same client for the same selection",
      checks: [
        { role: "control", kind: "member-equals", path: "issued", value: 2, why: "both grants were issued" },
        { role: "control", kind: "member-equals", path: "distinctGrants", value: true, why: "the two grants have distinct grant ids" },
        { role: "absence", kind: "member-equals", path: "distinctCredentials", value: true, why: "the two grants carry distinct credentials" },
      ],
    },
  ],
  expansions: [
    {
      ...base,
      label: "an owner read with a declared `expand` carries no expanded record",
      credential: "owner",
      procedure: "ownerExpand",
      path: "the owner's list of the stream with the relation the suite's declaration makes expandable",
      checks: [
        { role: "control", kind: "status", anyOf: [200, 400, 422], why: "the read was answered" },
        { role: "control", kind: "member-equals", path: "plainServed", value: true, why: "the same read without `expand` served records" },
        { role: "absence", kind: "member-equals", path: "expandedRecords", value: 0, why: "no record carries an `expanded` member" },
      ],
    },
  ],
};
