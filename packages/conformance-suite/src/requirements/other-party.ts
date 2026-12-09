// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Duties of another party in a deployment. A hosted client service runs the protocol for the apps it serves: each app
// is the Core client, with its own client_id, grant and purpose, and each app holds the data. A held-data duty then
// binds that app, not the service. The report says so, in its own outcome, and never counts it as a Pass.
//
// Prior art (OpenID certification, Inferno, EARL, assurance programmes): a requirement that belongs to another actor
// is marked as such and not counted against the assessed product; inapplicable, untested and other-actor results stay
// apart from observed results; one success count never mixes them.

/**
 * What a hosted client service states about itself: it keeps no record payload, and the data lives with another
 * party. Only a deployment's own adapter sets it. A target without it is unaffected.
 */
export interface HostedClientService {
  /** The party that holds the data instead of the service, in words a report reader knows. */
  readonly dataHolder: string;
  /** The service holds no record payload: no record, no copy and no derivative of one. */
  readonly holdsRecordPayload: false;
  /** Where the maker states this, such as a code path or a document. Shown with every record it places elsewhere. */
  readonly source: string;
}

/** A group of Core client records whose duty falls on whoever holds the data. */
export interface HolderDutyGroup {
  /** Why the duty falls on the holder, in the Core text's terms. */
  readonly basis: string;
  /** The Core lines that place the duty on the client that holds the data, as single lines or `from-to` ranges. */
  readonly coreLines: readonly string[];
  readonly id: string;
  /** Core client records in this group. */
  readonly recordIds: readonly string[];
  readonly title: string;
}

/** The app's part and, for a shared duty, the assertions that decide the service's part. */
export interface HostedClientDuty {
  readonly basis: string;
  readonly coreLines: readonly string[];
  readonly declarationSource?: string;
  readonly service?: {
    readonly basis: string;
    readonly caseIds: readonly string[];
    readonly missingInput?: string;
  };
}

/** The Core line citation and basis that put one record's duty on the holder. */
export interface OtherPartyDuty {
  readonly basis: string;
  readonly coreLines: readonly string[];
  readonly dataHolder: string;
  readonly declarationSource: string;
  readonly groupId: string;
  readonly groupTitle: string;
}

/**
 * Client records whose duty is the holder's, not a service's that keeps no record payload. Each group states the Core
 * lines that place its duty on the client that holds the data.
 */
export const HOLDER_DUTY_GROUPS: readonly HolderDutyGroup[] = [
  {
    basis:
      "The client builds, stores and syncs its own copy of the records; a service that keeps no copy has no copy to keep in step.",
    coreLines: ["2622-2624", "2629-2630"],
    id: "A1",
    recordIds: [
      "4.4-8",
      "4.4-9",
      "4.4-12",
      "4.4-13",
      "4.6-11",
      "8.L2247c",
      "8.L2247d",
      "8.12-13",
      "CL-3b",
      "CL-4",
      "CL-5a",
      "CL-5b",
      "CL-5c",
      "CL-10a",
      "CL-10b",
      "CL-10c",
      "CL-11b",
    ],
    title: "Stream Sync and the stored copy",
  },
  {
    basis:
      "The client decides which attester it trusts and verifies an evidence item itself; a service that forwards each item unchanged supplies no profile and makes no trust decision.",
    coreLines: ["2635"],
    id: "A2",
    recordIds: ["4.7-9", "4.7-10", "4.7-31", "4.7-35", "CL-16a", "CL-16b", "CL-16d", "CL-16e", "CL-16f"],
    title: "Evidence trust decisions",
  },
  {
    basis:
      "The client judges for itself whether the records suffice, runs its own disconnect flow, and decides how it hands record content to an automated agent.",
    coreLines: ["1268", "1582", "2644", "2765"],
    id: "A3",
    recordIds: ["6.15-15", "7.16-1", "7.16-2", "CL-25a", "S10-record-content-and-automated-agents-1"],
    title: "Screens and job logic of the app",
  },
  {
    basis:
      "The client chooses the purpose, the fields and the wording of its request, including any free-text commitment; a service relays them.",
    coreLines: ["1057", "1090-1091", "1210"],
    id: "A4",
    recordIds: ["6.R1057-2", "6.L1090-1-sn", "6.L1090-2", "6.L1091-1", "6.11-21", "S11-data-minimization-1"],
    title: "What the app asks for and says",
  },
  {
    basis: "The rules on training bind the client that holds the data and uses it.",
    coreLines: ["1164", "2636"],
    id: "A5",
    recordIds: ["6.9-1", "6.9-3", "6.9-4", "6.9-5", "CL-17a", "CL-17b", "CL-17c"],
    title: "AI training use of the data",
  },
  {
    basis: "The client holds the data, so it is the client that uses it after the grant ends.",
    coreLines: ["2638"],
    id: "A6",
    recordIds: ["CL-19a"],
    title: "Use of held data after the grant ends",
  },
  {
    basis:
      "The client counts the time that the held-data deadlines run on, including time it is suspended or powered off.",
    coreLines: ["1558"],
    id: "A7",
    recordIds: ["7.14-1b", "7.14-2", "7.14-3", "7.14-4", "7.14-5", "7.14-6"],
    title: "Clocks and deadlines",
  },
  {
    basis: "The client runs the lifecycle-query schedule and its retries; a service answers each attempt.",
    coreLines: ["1599-1608", "2640"],
    id: "A8",
    recordIds: [
      "7.L1608-1",
      "7-reconciliation-1604",
      "7-1599-0",
      "7.17-6",
      "7.17-8",
      "7-1608-5",
      "7-1608-8",
      "7.17-9",
      "CL-21a",
      "CL-21b",
      "CL-21d",
      "C1-1",
      "C1-3",
      "C1-4",
      "C1a-1",
      "C1a-2",
      "C1a-4",
      "C1a-5",
    ],
    title: "Reconciliation schedule and retries",
  },
  {
    basis:
      "The client holds the data, so it stops use, deletes, retains and keeps the records the erasure rules require.",
    coreLines: ["1633-1650", "1847-1849", "2641-2645"],
    id: "A9",
    recordIds: [
      "7-1597-0",
      "CL-22a",
      "C2-1",
      "C2-4",
      "C2-5",
      "C2-6",
      "C4-1",
      "CL-22b",
      "CL-23a",
      "CL-23b",
      "C5a-1",
      "C5a-2",
      "7-1633-0",
      "7.18-6",
      "7.18-7",
      "7.18-3",
      "7.18-4",
      "7.18-11",
      "7-1644-0",
      "7.18-13",
      "7.18-13b",
      "7.18-14",
      "7.18-15",
      "7.18-16",
      "7-erasure-1638",
      "C6-1",
      "C6-2",
      "C6-3",
      "C6-4",
      "7.24-4",
      "7.24-5",
      "7.24-6",
      "CL-6a",
      "CL-6b",
      "CL-25b",
      "P4-1",
      "P2-3",
      "C9-1",
      "C9-2",
      "C9-7",
    ],
    title: "Stop use, delete, retain and keep records",
  },
  {
    basis: "The client imposes the held-data duties on the parties acting for it and on its backups.",
    coreLines: ["1658-1662", "2643"],
    id: "A10",
    recordIds: [
      "7.19-1",
      "7.19-2",
      "7.19-3",
      "7.19-4",
      "7.19-5",
      "7.19-6",
      "7.19-7",
      "CL-24",
      "C8-1",
      "C8-2",
      "C8-3",
      "O5-2",
    ],
    title: "Parties acting for the client and backups",
  },
  {
    basis: "The client that holds the data decides whether and to whom it discloses it.",
    coreLines: ["1668-1676", "2648-2650"],
    id: "A11",
    recordIds: [
      "7.20-1",
      "7.20-2",
      "7.20-3",
      "7.20-4",
      "7.20-8",
      "7.20-9",
      "CL-29",
      "CL-30a",
      "CL-30b",
      "CL-30c",
      "CL-31a",
      "CL-31b",
      "O1-1",
      "O2-1",
      "O3-1",
      "O4-1",
      "O5-1",
      "O5-3",
      "O8-1",
      "O8-2",
      "O9-1",
      "O10-1",
      "O10-2",
    ],
    title: "Disclosure to independent recipients",
  },
];

const GROUP_BY_RECORD = new Map(
  HOLDER_DUTY_GROUPS.flatMap((group) => group.recordIds.map((id) => [id, group] as const))
);

/** A declaration holds only if it states that the service holds no payload and names who does. */
export function hostedClientServiceProblem(declaration: HostedClientService | undefined): string | undefined {
  if (!declaration) {
    return undefined;
  }
  const { dataHolder, holdsRecordPayload, source } = declaration as Partial<HostedClientService>;
  if (holdsRecordPayload !== false) {
    return "A hosted client service declaration must state that the service holds no record payload.";
  }
  if (typeof dataHolder !== "string" || dataHolder.trim().length === 0) {
    return "A hosted client service declaration must name who holds the data.";
  }
  return typeof source === "string" && source.trim().length > 0
    ? undefined
    : "A hosted client service declaration must say where the maker states it.";
}

/**
 * The duty a hosted client service places on the data holder for this record, or undefined when the record's duty
 * stays with the assessed service. An invalid declaration places nothing.
 */
export function otherPartyDuty(
  recordId: string,
  declaration: HostedClientService | undefined,
  allocation?: HostedClientDuty
): OtherPartyDuty | undefined {
  const group = GROUP_BY_RECORD.get(recordId);
  const duty = allocation ?? group;
  if (!(declaration && duty) || hostedClientServiceProblem(declaration)) {
    return undefined;
  }
  return {
    basis: duty.basis,
    coreLines: duty.coreLines,
    dataHolder: declaration.dataHolder,
    declarationSource: allocation?.declarationSource ?? declaration.source,
    groupId: group?.id ?? "app",
    groupTitle: group?.title ?? "Duties of the app",
  };
}

export const appDuty = (coreLine: string, basis: string): HostedClientDuty => ({ basis, coreLines: [coreLine] });

/** A summary cannot close a more specific duty on the same assessed part. */
export const CLIENT_RECORD_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  "CL-26a": ["7.18-18"],
};

export const sharedDuty = (
  coreLine: string,
  basis: string,
  assessedPart: string,
  caseIds: readonly string[],
  missingInput?: string
): HostedClientDuty => ({
  ...appDuty(coreLine, basis),
  service: { basis: assessedPart, caseIds, ...(missingInput === undefined ? {} : { missingInput }) },
});

/**
 * Authorization-server records whose duty, or a part of it, Core places on the client that holds the data. The duty
 * is the client's whoever the target is, so it needs no target declaration: Core's own sentence names the client.
 * Each one cites the line that assigns it. The part the authorization server owns stays observed through the
 * assertions listed under `service`. A client under test judges its half through the client records of the same case.
 */
export const CORE_CLIENT_DUTIES: Readonly<Record<string, HostedClientDuty>> = {
  "P3-2": sharedDuty(
    "2669",
    "Core line 2669 (case P3): `the client deletes its G copy` is the client's duty; it deletes the copy it holds of the revoked grant G.",
    "The authorization server answers `erase` for the revoked grant G after the owner narrows with delete.",
    ["AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields@P3-2"]
  ),
  "P3-4": appDuty(
    "2669",
    "Core line 2669 (case P3): `Relabeling an old G acquisition never evades its instruction` binds the client, which alone acquires data and chooses under which grant to label it. The authorization server issues no label."
  ),
};

/** The duty Core itself places on the client for an authorization-server record, or undefined. */
export function coreClientDuty(recordId: string): OtherPartyDuty | undefined {
  const duty = CORE_CLIENT_DUTIES[recordId];
  return (
    duty && {
      basis: duty.basis,
      coreLines: duty.coreLines,
      dataHolder: "the client that holds the data",
      declarationSource: "Core line 2669, the narrowing case P3: the sentence names the client",
      groupId: "P3",
      groupTitle: "Client duties in the narrowing case",
    }
  );
}
