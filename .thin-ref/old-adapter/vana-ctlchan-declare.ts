// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `declare` control this kit's Personal Server declares to the suite, as `TargetAdapter.controls.declare`.
//
// Two operations are bound, each through the product's ordinary routes and nothing else:
//   revise                 the operator publishes a new version of a source's declaration (POST /pdpp/declarations, the
//                          route `stageSchema` in vana-ps-blobhttp.ts already uses): the field-refusal source's, with the
//                          first denied fixture field declared or not, or the seed source's, with the `unit` member of
//                          the priced stream declared or not (vana-ctlchan-declare-meaning.ts). The case reads the
//                          result from the product's own reads.
//   set-owner-eligibility  the owner's connections of the selection source, through vanaEligibility
//                          (vana-ps-eligibility.ts): eligible keeps or registers one, ineligible removes them all.
// Every other request throws NotSupportedError. Nothing here edits product code, answers for the product or
// injects a fault.

import type { TargetAdapter } from "@pdpp/conformance-suite";
import { projectionMeaningRevision, PROJECTION_MEANING_UNIT_FIELD } from "./vana-ctlchan-declare-meaning.ts";
import { DENIED_FIELDS, refusalDeclaration, VANA_FIELD_REFUSAL_STREAM } from "./vana-ps-blobhttp.ts";
import { VANA_PROJECTION_MEANING_STREAM } from "./vana-ps-selection-s4.ts";

type Controls = NonNullable<TargetAdapter["controls"]>;
type DeclareBinding = NonNullable<Controls["declare"]>;
type DeclareRun = Extract<DeclareBinding, { readonly kind: "binding" }>["run"];
type Eligibility = (value: "eligible" | "no-instance") => Promise<void>;

export interface DeclareControlConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  /** The operator credential for POST /pdpp/declarations. Without it no revision can be published. */
  readonly operatorToken?: string | undefined;
  /** The owner-eligibility member, read when a request arrives: the family that owns it is built after the adapter. */
  readonly setEligibility: () => Eligibility | undefined;
}

const unsupported = (text: string) => new DOMException(text, "NotSupportedError");

export function vanaDeclareControl(config: DeclareControlConfig): Pick<Controls, "declare"> {
  const base = config.baseUrl.replace(/\/$/u, "");
  let version = 0;
  const run: DeclareRun = async (request) => {
    if (request.action === "revise") {
      const { stream, field, declared } = (request.declaration ?? {}) as {
        stream?: unknown;
        field?: unknown;
        declared?: unknown;
      };
      if (!config.operatorToken) throw unsupported("No operator credential to publish a declaration.");
      const refusalField = stream === VANA_FIELD_REFUSAL_STREAM && field === DENIED_FIELDS[0];
      const meaningField = stream === VANA_PROJECTION_MEANING_STREAM && field === PROJECTION_MEANING_UNIT_FIELD;
      if (!(refusalField || meaningField) || typeof declared !== "boolean") {
        throw unsupported(
          `The kit revises only the ${DENIED_FIELDS[0]} field of the ${VANA_FIELD_REFUSAL_STREAM} stream and the ${PROJECTION_MEANING_UNIT_FIELD} field of the ${VANA_PROJECTION_MEANING_STREAM} stream.`
        );
      }
      version += 1;
      const label = `declare-revise-${crypto.randomUUID()}-${version}`;
      const response = await config.http(`${base}/pdpp/declarations`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify(meaningField ? projectionMeaningRevision(label, declared) : refusalDeclaration(label, declared)),
      });
      if (response.status !== 200) throw new Error(`POST /pdpp/declarations answered ${response.status}.`);
      return { source: request.source, revision: label };
    }
    if (request.action === "set-owner-eligibility") {
      const set = config.setEligibility();
      if (!set || typeof request.eligible !== "boolean") throw unsupported("No owner eligibility route is available.");
      await set(request.eligible ? "eligible" : "no-instance");
      return { source: request.source, eligibility: request.eligible };
    }
    throw unsupported(`The kit declares no ${request.action} for a source declaration.`);
  };
  return { declare: { kind: "binding", run } };
}
