// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** A way the deployment can come back with history that omits an acknowledged terminal event (Core 1814, 1817-1828). */
export type RestorePath = "backup" | "stale-replica" | "history-loss" | "database-only";

export const PDPP_CONFORMANCE_CONTROLS_V1 = "pdpp-conformance-controls/1" as const;

type OpaqueRef = string;
type Role = "authorization-server" | "resource-server" | "source-declaration" | "client";
type Topology = "co-located" | "separated" | "standalone";
type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

// biome-ignore assist/source/useSortedInterfaceMembers: members follow the contract's operation order, as the README lists them.
export interface ControlRequestsV1 {
  deployment: {
    readonly action: "boot" | "reset" | "tear-down";
    readonly deployment: OpaqueRef;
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
  identities: {
    readonly action: "arrange" | "observe-representative";
    readonly owner: OpaqueRef;
    readonly relationship?: "primary" | "second-subject" | "grantor";
    /** For a grantor: the capacity in which the grantor approves on the subject's behalf (Core 1445-1453). */
    readonly capacity?: string;
    /** For a grantor: the deployment or profile evidence that establishes the grantor's authority (Core 1445-1453). */
    readonly grantorAuthority?: OpaqueRef;
  };
  declare: {
    readonly action: "publish" | "revise" | "read" | "set-owner-eligibility";
    readonly source: OpaqueRef;
    readonly revision?: string;
    readonly declaration?: JsonValue;
    readonly owner?: OpaqueRef;
    readonly eligible?: boolean;
  };
  seed: {
    readonly action: "create" | "edit" | "delete";
    readonly source: OpaqueRef;
    readonly item: { readonly kind: "record" | "blob"; readonly id: string; readonly content?: JsonValue | Uint8Array };
    /** A collection run on the source: its success, failure or confirmation sets the freshness values (Core 2184-2195). */
    readonly collection?: "success" | "failure" | "confirmation";
    /** When the collection completed, as an RFC 3339 date-time (Core 2184-2195). */
    readonly completedAt?: string;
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
    /** The owner's language preference, set at the authorization server with `set-language`. It outranks `uiLocales` (Core 1075-1082). */
    readonly language?: string;
    readonly identifierDisclosure?: "pairwise" | "chosen";
    /** Representative approval: each grantor and the capacity they approve in (Core 1445-1453). */
    readonly grantors?: readonly { readonly owner: OpaqueRef; readonly capacity: string }[];
    /** The deployment or profile evidence that establishes the grantors' authority (Core 1445-1453). */
    readonly grantorAuthority?: OpaqueRef;
    /** Whether the deployment policy requires the grantors to approve together (Core 1445-1453). */
    readonly jointGrantors?: boolean;
    /** The `ui_locales` of the request, in request order (Core 1075-1082). */
    readonly uiLocales?: readonly string[];
  };
  lifecycle: {
    readonly action: "end" | "withdraw" | "record-erasure" | "narrow" | "disable-token" | "show-ending";
    readonly subject: OpaqueRef;
    readonly disposition?: string;
    readonly selection?: JsonValue;
    /** `security` ends a grant the owner did not ask to end. The owner is shown the reason (Core 1566). */
    readonly cause?: "owner" | "security";
    readonly reason?: string;
    /** `whole-client` and `server` act on every grant in scope, not one grant (Core 1574, 2562). */
    readonly scope?: "grant" | "whole-client" | "server";
    /** Every grant the action covers. The authorization server must list the complete set (Core 1566, 1574). */
    readonly affected?: readonly OpaqueRef[];
    /** An erasure elected before the grant ends takes effect at its end when `advance` (Core 1578). */
    readonly election?: "advance" | "immediate";
  };
  clock: {
    readonly action: "advance" | "declare-test-lifetimes";
    readonly seconds?: number;
    /** An absolute instant, in epoch milliseconds, that `advance` reaches instead of `seconds`. */
    readonly untilMs?: number;
    readonly lifetimes?: Readonly<Record<string, number>>;
  };
  restart: {
    readonly action: "stop" | "restart";
    readonly deployment: OpaqueRef;
    /** Restore from a backup taken before a terminal event, from a stale replica, or after history loss (Core 1817-1828, D1, D1a, D4). */
    readonly restoreFrom?: RestorePath;
    /** The acknowledged terminal event that the restored state may lack (Core 1817-1828, D1, D1a, D4). */
    readonly terminalEvent?: OpaqueRef;
    /** The backup to restore, as the deployment's own capture named it. Absent: the deployment's latest backup. */
    readonly backup?: OpaqueRef;
  };
  peers: {
    readonly action: "bind";
    readonly peer: {
      readonly kind: "external-as" | "issuer" | "upstream" | "companion-rs" | "declaration-host";
      readonly address: string;
      /** For a declaration host: each redirect target the host returns, in order (Core 940-944). */
      readonly redirects?: readonly string[];
      /** For a declaration host: the destination address that each connection is validated against (Core 940-944). */
      readonly destinationAddress?: string;
    };
  };
  "app-driver": {
    readonly action: "authorize" | "read" | "sync" | "refresh" | "disconnect" | "redeliver";
    readonly application: OpaqueRef;
    /** The scenario's `kind` selects which named input below it needs: `downstream-holders`, `restore-replay` or `clock-rollback`. */
    readonly scenario: JsonValue;
    /** Scenario `downstream-holders`: each party that holds or processes data for the client (Core 1558-1662, 2683). */
    readonly downstreamHolders?: readonly OpaqueRef[];
    /** Scenario `restore-replay`: the restored backup whose deletion state must be replayed first (Core 1642). */
    readonly restoredBackup?: OpaqueRef;
    /** Scenario `clock-rollback`: how far the clock moved back, which must not extend any deadline (Core 1558). */
    readonly clockRollbackSeconds?: number;
  };
}

// biome-ignore assist/source/useSortedInterfaceMembers: members follow the contract's operation order, as the README lists them.
export interface ControlObservationsV1 {
  deployment: {
    readonly identity: string;
    readonly roles: readonly Role[];
    readonly topology: Topology;
    readonly components: readonly string[];
    readonly state: "ready" | "reset" | "stopped";
  };
  clients: { readonly client: OpaqueRef; readonly method: string; readonly registered: boolean };
  identities: {
    readonly owner: OpaqueRef;
    readonly ownerCredential?: OpaqueRef;
    readonly ownerSession?: OpaqueRef;
    readonly assignedSubject?: OpaqueRef;
  };
  declare: {
    readonly source: OpaqueRef;
    readonly revision?: string;
    readonly observedDeclaration?: JsonValue;
    readonly eligibility?: boolean;
  };
  seed: { readonly id: string; readonly state: "present" | "absent"; readonly receipt?: OpaqueRef };
  "owner-review": {
    readonly phase: "pending" | "approved" | "denied";
    readonly html?: string;
    readonly image?: OpaqueRef;
    readonly receipt?: OpaqueRef;
  };
  lifecycle: { readonly changed: boolean; readonly endingView?: OpaqueRef; readonly receipt?: OpaqueRef };
  /** `effectiveTime` is the instant the clock was set to, in epoch milliseconds as a decimal string. */
  clock: { readonly effectiveTime?: string; readonly lifetimes?: Readonly<Record<string, number>> };
  restart: { readonly state: "stopped" | "ready"; readonly persistedState?: boolean };
  peers: { readonly bound: boolean; readonly peer: OpaqueRef };
  "app-driver": { readonly displayed: JsonValue; readonly stored: JsonValue };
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

function has(draft: unknown, path: string): boolean {
  return readInput(draft, path) !== undefined;
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && !value.trim());
}

/** Lists that may be empty because an empty list is a complete answer: no redirect, or no requested locale. */
const EMPTY_LIST_IS_ANSWER: ReadonlySet<string> = new Set(["redirects", "uiLocales"]);

/**
 * A rule gives the named inputs an operation needs for the fields a draft already sets. Each rule starts from the
 * operation's common inputs. A named optional input is required only when the draft declares the scenario it belongs
 * to, and the inputs of one scenario come together: a draft that sets one of them must set the rest.
 */
type InputRule = (draft: unknown, common: readonly string[]) => readonly string[];

const clientInputs: InputRule = (draft, common) => {
  if (!readInput(draft, "registration")) {
    return common;
  }
  switch (readInput(draft, "action")) {
    case "set-name-and-trust":
      return [...common, "registration.displayName", "registration.trusted"];
    case "register":
      return readInput(draft, "registration.kind") === "hosted"
        ? [...common, "registration.kind", "registration.authMethod", "registration.clientIdUrl"]
        : [...common, "registration.kind", "registration.authMethod"];
    default:
      return common;
  }
};

const identityInputs: InputRule = (draft, common) =>
  readInput(draft, "relationship") === "grantor" ? [...common, "capacity", "grantorAuthority"] : common;

const declareInputs: InputRule = (draft, common) => {
  switch (readInput(draft, "action")) {
    case "publish":
    case "revise":
      return [...common, "revision", "declaration"];
    case "read":
      return [...common, "revision"];
    case "set-owner-eligibility":
      return [...common, "owner", "eligible"];
    default:
      return common;
  }
};

const seedInputs: InputRule = (draft, common) => {
  const action = readInput(draft, "action");
  const item = readInput(draft, "item")
    ? [...common, "item.kind", "item.id", ...(action === "create" || action === "edit" ? ["item.content"] : [])]
    : common;
  return has(draft, "collection") || has(draft, "completedAt") ? [...item, "collection", "completedAt"] : item;
};

const peerInputs: InputRule = (draft, common) => {
  if (!has(draft, "peer")) {
    return common;
  }
  const declarationHost = readInput(draft, "peer.kind") === "declaration-host";
  return [
    ...common,
    "peer.kind",
    "peer.address",
    ...(declarationHost ? ["peer.redirects", "peer.destinationAddress"] : []),
  ];
};

const ownerReviewInputs: InputRule = (draft, common) => {
  switch (readInput(draft, "action")) {
    case "deny":
      return [...common, "reason"];
    case "narrow":
      return [...common, "selection"];
    case "set-expiry":
      return [...common, "expiresAt"];
    case "set-language":
      return [...common, "language"];
    case "elect-identifier":
      return [...common, "identifierDisclosure"];
    case "approve":
      return ["grantors", "grantorAuthority", "jointGrantors"].some((input) => has(draft, input))
        ? [...common, "grantors", "grantors.capacity", "grantorAuthority", "jointGrantors"]
        : common;
    case "show":
      return has(draft, "language") || has(draft, "uiLocales") ? [...common, "language", "uiLocales"] : common;
    default:
      return common;
  }
};

const endInputs = (draft: unknown, common: readonly string[]): readonly string[] => {
  if (readInput(draft, "cause") === "security") {
    return [...common, "reason"];
  }
  const scope = readInput(draft, "scope");
  return [...common, "disposition", ...(scope === "whole-client" || scope === "server" ? ["affected"] : [])];
};

const lifecycleInputs: InputRule = (draft, common) => {
  switch (readInput(draft, "action")) {
    case "end":
    case "withdraw":
      return endInputs(draft, common);
    case "record-erasure":
      return [...common, "election"];
    case "narrow":
      return [...common, "selection"];
    default:
      return common;
  }
};

const clockInputs: InputRule = (draft, common) => {
  switch (readInput(draft, "action")) {
    case "advance":
      return [...common, has(draft, "untilMs") ? "untilMs" : "seconds"];
    case "declare-test-lifetimes":
      return [...common, "lifetimes"];
    default:
      return common;
  }
};

const restartInputs: InputRule = (draft, common) =>
  has(draft, "restoreFrom") || has(draft, "terminalEvent") ? [...common, "restoreFrom", "terminalEvent"] : common;

const appDriverInputs: InputRule = (draft, common) => {
  switch (readInput(draft, "scenario.kind")) {
    case "downstream-holders":
      return [...common, "downstreamHolders"];
    case "restore-replay":
      return [...common, "restoredBackup"];
    case "clock-rollback":
      return [...common, "clockRollbackSeconds"];
    default:
      return common;
  }
};

const INPUT_RULES: { readonly [K in ControlNameV1]: InputRule } = {
  deployment: (_draft, common) => common,
  clients: clientInputs,
  identities: identityInputs,
  declare: declareInputs,
  seed: seedInputs,
  "owner-review": ownerReviewInputs,
  lifecycle: lifecycleInputs,
  clock: clockInputs,
  restart: restartInputs,
  peers: peerInputs,
  "app-driver": appDriverInputs,
};

function neededFields(operation: ControlNameV1, draft: unknown): readonly string[] {
  return INPUT_RULES[operation](draft, CONTROL_OPERATIONS_V1[operation].inputs as readonly string[]);
}

/** A named input is missing when it is absent or blank, or when a list it needs has no item. */
function isMissingInput(draft: unknown, input: string): boolean {
  if (input === "grantors.capacity") {
    const grantors = readInput(draft, "grantors");
    return (
      Array.isArray(grantors) &&
      grantors.length > 0 &&
      grantors.some((grantor) => isBlank(readInput(grantor, "capacity")))
    );
  }
  const value = readInput(draft, input);
  if (Array.isArray(value)) {
    const leaf = input.slice(input.lastIndexOf(".") + 1);
    return value.length === 0 && !EMPTY_LIST_IS_ANSWER.has(leaf);
  }
  return isBlank(value);
}

/** The named inputs that a concrete action needs and does not have. Pure: it runs no control. */
export function missingInputsV1(operation: ControlNameV1, draft: unknown): readonly string[] {
  return neededFields(operation, draft).filter((input) => isMissingInput(draft, input));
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
    for (const input of missingInputsV1(operation, draft)) {
      missing.push({ kind: "input", operation, input });
    }
  }
  return missing;
}

/** One Not run line for one missing operation or input, with a way to proceed. */
export function missingLineV1(item: MissingControlV1): string {
  return item.kind === "operation"
    ? `Not run: ${item.operation} is unbound. Supply an automated binding or a tester step to ${CONTROL_OPERATIONS_V1[item.operation].testerStep}.`
    : `Not run: ${item.operation} is missing input ${item.input}. Supply ${item.input} for this operation in the test arrangement.`;
}

/** One stable Not run message, with one line and a way to proceed for each missing item. */
export function missingControlMessageV1(missing: readonly MissingControlV1[]): string {
  return missing.map(missingLineV1).join("\n");
}
