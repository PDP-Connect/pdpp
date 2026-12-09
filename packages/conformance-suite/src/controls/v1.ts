// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export const PDPP_CONFORMANCE_CONTROLS_V1 = "pdpp-conformance-controls/1" as const;

type OpaqueRef = string;
type Role = "authorization-server" | "resource-server" | "source-declaration" | "client";
type Topology = "co-located" | "separated" | "standalone";
type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface ControlRequestsV1 {
  "app-driver": {
    readonly action: "authorize" | "read" | "sync" | "refresh" | "disconnect" | "redeliver";
    readonly application: OpaqueRef;
    readonly scenario: JsonValue;
  };
  clients:
    | {
        readonly action: "register";
        readonly client: OpaqueRef;
        readonly registration: {
          readonly kind: "public" | "confidential" | "hosted";
          readonly authMethod: string;
          readonly clientIdUrl?: string;
        };
      }
    | {
        readonly action: "set-name-and-trust";
        readonly client: OpaqueRef;
        readonly registration: { readonly displayName: string; readonly trusted: boolean };
      };
  clock: {
    readonly action: "advance" | "declare-test-lifetimes";
    readonly seconds?: number;
    readonly lifetimes?: Readonly<Record<string, number>>;
  };
  declare: {
    readonly action: "publish" | "revise" | "read" | "set-owner-eligibility";
    readonly source: OpaqueRef;
    readonly revision?: string;
    readonly declaration?: JsonValue;
    readonly owner?: OpaqueRef;
    readonly eligible?: boolean;
  };
  deployment: {
    readonly action: "boot" | "reset" | "tear-down";
    readonly deployment: OpaqueRef;
  };
  identities: {
    readonly action: "arrange" | "observe-representative";
    readonly owner: OpaqueRef;
    readonly relationship?: "primary" | "second-subject";
  };
  lifecycle: {
    readonly action: "end" | "withdraw" | "record-erasure" | "narrow" | "disable-token" | "show-ending";
    readonly subject: OpaqueRef;
    readonly disposition?: string;
    readonly selection?: JsonValue;
  };
  "owner-review": {
    readonly action: "show" | "approve" | "deny" | "narrow" | "set-expiry" | "set-language" | "elect-identifier";
    readonly pending: OpaqueRef;
    readonly owner: OpaqueRef;
    readonly reason?: string;
    readonly selection?: {
      readonly streams?: readonly string[];
      readonly fields?: readonly string[];
      readonly instances?: readonly string[];
    };
    readonly expiresAt?: string;
    readonly language?: string;
    readonly identifierDisclosure?: "pairwise" | "chosen";
  };
  peers: {
    readonly action: "bind";
    readonly peer: {
      readonly kind: "external-as" | "issuer" | "upstream" | "storage-authority" | "companion-rs";
      readonly address: string;
    };
  };
  restart: {
    readonly action: "stop" | "restart";
    readonly deployment: OpaqueRef;
  };
  seed: {
    readonly action: "create" | "edit" | "delete";
    readonly source: OpaqueRef;
    readonly item: { readonly kind: "record" | "blob"; readonly id: string; readonly content?: JsonValue | Uint8Array };
  };
}

export interface ControlObservationsV1 {
  "app-driver": { readonly displayed: JsonValue; readonly stored: JsonValue };
  clients: { readonly client: OpaqueRef; readonly method: string; readonly registered: boolean };
  clock: { readonly effectiveTime?: string; readonly lifetimes?: Readonly<Record<string, number>> };
  declare: {
    readonly source: OpaqueRef;
    readonly revision?: string;
    readonly observedDeclaration?: JsonValue;
    readonly eligibility?: boolean;
  };
  deployment: {
    readonly identity: string;
    readonly roles: readonly Role[];
    readonly topology: Topology;
    readonly components: readonly string[];
    readonly state: "ready" | "reset" | "stopped";
  };
  identities: {
    readonly owner: OpaqueRef;
    readonly ownerCredential?: OpaqueRef;
    readonly ownerSession?: OpaqueRef;
    readonly assignedSubject?: OpaqueRef;
  };
  lifecycle: { readonly changed: boolean; readonly endingView?: OpaqueRef; readonly receipt?: OpaqueRef };
  "owner-review": {
    readonly phase: "pending" | "approved" | "denied";
    readonly html?: string;
    readonly image?: OpaqueRef;
    readonly receipt?: OpaqueRef;
  };
  peers: { readonly bound: boolean; readonly peer: OpaqueRef };
  restart: { readonly state: "stopped" | "ready"; readonly persistedState?: boolean };
  seed: { readonly id: string; readonly state: "present" | "absent"; readonly receipt?: OpaqueRef };
}

export type ControlNameV1 = keyof ControlRequestsV1;
export type ControlAudienceV1 = "server" | "client";

function describe<K extends ControlNameV1>(
  audience: ControlAudienceV1,
  inputs: readonly (keyof ControlRequestsV1[K])[],
  observed: readonly (keyof ControlObservationsV1[K])[],
  testerStep: string
) {
  return { audience, availability: "binding or tester step", inputs, observed, testerStep } as const;
}

/** The suite publishes the controls; the product can bind them or provide a documented tester step. */
export const CONTROL_OPERATIONS_V1 = {
  deployment: describe<"deployment">(
    "server",
    ["action", "deployment"],
    ["identity", "roles", "topology", "components", "state"],
    "boot, reset or tear down the disposable deployment and record its identity and topology"
  ),
  clients: describe<"clients">(
    "server",
    ["action", "client", "registration"],
    ["client", "method", "registered"],
    "register the synthetic client or set its operator-held name and trust"
  ),
  identities: describe<"identities">(
    "server",
    ["action", "owner"],
    ["owner", "ownerCredential", "ownerSession", "assignedSubject"],
    "arrange the synthetic owner or second subject and record the subject assigned by the AS"
  ),
  declare: describe<"declare">(
    "server",
    ["action", "source"],
    ["source", "revision", "observedDeclaration", "eligibility"],
    "use the publisher or owner surface to install, read or accept the declaration"
  ),
  seed: describe<"seed">(
    "server",
    ["action", "source", "item"],
    ["id", "state", "receipt"],
    "create, edit or delete the synthetic item through the ordinary producer path"
  ),
  "owner-review": describe<"owner-review">(
    "server",
    ["action", "pending", "owner"],
    ["phase", "html", "image", "receipt"],
    "act on the pending request in the synthetic owner's review and capture what was shown"
  ),
  lifecycle: describe<"lifecycle">(
    "server",
    ["action", "subject"],
    ["changed", "endingView", "receipt"],
    "use the existing owner or operator action and capture the ending view or receipt"
  ),
  clock: describe<"clock">(
    "server",
    ["action"],
    ["effectiveTime", "lifetimes"],
    "advance the test clock or supply the short test lifetimes as PIXIT values"
  ),
  restart: describe<"restart">(
    "server",
    ["action", "deployment"],
    ["state", "persistedState"],
    "stop or restart the disposable deployment without replacing its state"
  ),
  peers: describe<"peers">(
    "server",
    ["action", "peer"],
    ["bound", "peer"],
    "point the disposable deployment at the suite-run peer"
  ),
  "app-driver": describe<"app-driver">(
    "client",
    ["action", "application", "scenario"],
    ["displayed", "stored"],
    "drive the synthetic client app through the requested action and capture what it showed and stored"
  ),
} satisfies Record<ControlNameV1, { readonly audience: ControlAudienceV1 }>;

export const CONTROL_CONTRACT_V1 = {
  id: PDPP_CONFORMANCE_CONTROLS_V1,
  operations: CONTROL_OPERATIONS_V1,
} as const;

export type ControlBindingV1 = {
  readonly [K in ControlNameV1]?:
    | { readonly kind: "binding"; readonly run: (request: ControlRequestsV1[K]) => Promise<ControlObservationsV1[K]> }
    | { readonly kind: "tester-step"; readonly instructions: string };
};

/** Incomplete scenario inputs can be checked without running a product control. */
type Draft<T> = T extends Uint8Array | readonly unknown[]
  ? T
  : T extends object
    ? { readonly [K in keyof T]?: Draft<T[K]> }
    : T;
export type ControlDraftsV1 = { readonly [K in ControlNameV1]?: Draft<ControlRequestsV1[K]> };

export type MissingControlV1 =
  | { readonly kind: "operation"; readonly operation: ControlNameV1 }
  | { readonly kind: "input"; readonly operation: ControlNameV1; readonly input: string };

function readInput(draft: unknown, path: string): unknown {
  let value = draft;
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) {
      return undefined;
    }
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function neededFields(operation: ControlNameV1, draft: { readonly action?: string }): readonly string[] {
  const common = CONTROL_OPERATIONS_V1[operation].inputs;
  const action = draft.action;
  switch (operation) {
    case "clients":
      if (!readInput(draft, "registration")) {
        return common;
      }
      if (action === "set-name-and-trust") {
        return [...common, "registration.displayName", "registration.trusted"];
      }
      if (action === "register") {
        const hosted = readInput(draft, "registration.kind") === "hosted";
        return [
          ...common,
          "registration.kind",
          "registration.authMethod",
          ...(hosted ? ["registration.clientIdUrl"] : []),
        ];
      }
      return common;
    case "seed":
      if (!readInput(draft, "item")) {
        return common;
      }
      return [...common, "item.kind", "item.id", ...(action === "create" || action === "edit" ? ["item.content"] : [])];
    case "peers":
      return readInput(draft, "peer") ? [...common, "peer.kind", "peer.address"] : common;
    case "declare":
      if (action === "publish" || action === "revise") {
        return [...common, "revision", "declaration"];
      }
      if (action === "read") {
        return [...common, "revision"];
      }
      if (action === "set-owner-eligibility") {
        return [...common, "owner", "eligible"];
      }
      return common;
    case "owner-review":
      if (action === "deny") {
        return [...common, "reason"];
      }
      if (action === "narrow") {
        return [...common, "selection"];
      }
      if (action === "set-expiry") {
        return [...common, "expiresAt"];
      }
      if (action === "set-language") {
        return [...common, "language"];
      }
      if (action === "elect-identifier") {
        return [...common, "identifierDisclosure"];
      }
      return common;
    case "clock":
      if (action === "advance") {
        return [...common, "seconds"];
      }
      if (action === "declare-test-lifetimes") {
        return [...common, "lifetimes"];
      }
      return common;
    case "lifecycle":
      if (action === "end" || action === "withdraw") {
        return [...common, "disposition"];
      }
      if (action === "narrow") {
        return [...common, "selection"];
      }
      return common;
    default:
      return common;
  }
}

/**
 * Inventory checks have no side effects. If supplied, drafts identify the suite's concrete requested action and
 * expose missing inputs before the tester is prompted. A client-only report does not require the server controls.
 */
export function missingControlsV1(
  bindings: ControlBindingV1,
  drafts: ControlDraftsV1 = {},
  audience?: ControlAudienceV1
): readonly MissingControlV1[] {
  const missing: MissingControlV1[] = [];
  for (const operation of Object.keys(CONTROL_OPERATIONS_V1) as ControlNameV1[]) {
    const description = CONTROL_OPERATIONS_V1[operation];
    if (audience && audience !== description.audience) {
      continue;
    }
    const binding = bindings[operation];
    if (!binding || (binding.kind === "tester-step" && !binding.instructions.trim())) {
      missing.push({ kind: "operation", operation });
    }
    const draft = drafts[operation];
    if (!draft) {
      continue;
    }
    for (const input of neededFields(operation, draft)) {
      const value = readInput(draft, input);
      if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
        missing.push({ kind: "input", operation, input });
      }
    }
  }
  return missing;
}

/** One stable Not run message, with one line and a way to proceed for each missing item. */
export function missingControlMessageV1(missing: readonly MissingControlV1[]): string {
  return missing
    .map((item) =>
      item.kind === "operation"
        ? `Not run: ${item.operation} is unbound. Supply an automated binding or a tester step to ${CONTROL_OPERATIONS_V1[item.operation].testerStep}.`
        : `Not run: ${item.operation} is missing input ${item.input}. Supply ${item.input} for this operation in the test arrangement.`
    )
    .join("\n");
}
