// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1814: the lifecycle durability rules about a restore, failover or rollback bind the paths the AS declares its
// mechanism detects. An AS that declares it detects none (`detectedRestorePaths: []`) has no such path, so a record whose
// whole condition is one of these does not apply to it. Core still asks that AS to disclose the limitation, to record each
// event before acknowledging it and never to reuse an id after any restore: those records are not listed here.
//
// An empty list says nothing of a replica, or of a server that knows its history is unavailable. A server with a single
// store that detects no restore has no state in which it runs but knows its history is unavailable, so those records also
// need the kit's `singleStoreNoReplica` statement.

import type { RequirementRecord } from "../requirements/catalog.ts";
import type { RestorePath } from "../controls/v1.ts";
import type { DeclaredInapplicability, TargetDeclarations } from "../requirements/declared-outcomes.ts";

/** The Core line and its verbatim condition. Every one is about a restore, or about the state that detecting one leaves. */
const DECLARED_RESTORE_CONDITIONS: ReadonlySet<string> = new Set([
  "1817: A backup restore or a failover through a path that the AS declares its mechanism detects",
  "1820: A replica or restored store may be unable to show that it includes those events",
  "1821: A restore of the data that read enforcement uses",
  "1823: After a restore or failover through a declared path",
  "1823: If an enforcement point cannot establish currency",
  "1824: On a declared path",
  "1826: While its history is unavailable",
  "2560: After restore or failover",
  "2560: While its history is unavailable",
  "2685: restores a backup taken before it, or answers from a stale replica",
  "2686: restores its main store from a backup in which G and its tokens are live",
  "2686: the restore runs through a declared path, and the backup predates redemption of an authorization code and consumption of a `single_use` grant",
  "2689: Except in the fourth variant",
  "2689: Each restore runs through a path that the AS declares it detects",
  "2689: for an AS that keeps loss-detection evidence outside the store's failure domain",
  "2689: an AS with one store acknowledges erasure E, then restores a snapshot that predates E",
]);

/** Those of the conditions above that only a server with a replica, or one that knows it lacks history, can meet. */
const REPLICA_OR_UNAVAILABLE_CONDITIONS: ReadonlySet<string> = new Set([
  "1820: A replica or restored store may be unable to show that it includes those events",
  "1826: While its history is unavailable",
  "2560: While its history is unavailable",
  "2685: restores a backup taken before it, or answers from a stale replica",
]);

export function needsDeclaredRestorePath({ trigger }: Pick<RequirementRecord, "trigger">): boolean {
  return trigger.kind === "core-condition" && DECLARED_RESTORE_CONDITIONS.has(`${trigger.coreLine}: ${trigger.condition}`);
}

/**
 * Adds "does not apply" for each such record when the deployment declares that it detects no restore path, and for one
 * about a replica or unavailable history only when it also declares one store and no replica. A deployment that declares a
 * path, or states no list, changes nothing. As with every declaration, an observed pass or fail stands over it.
 */
export function withUndetectedRestoreDeclaration(
  records: readonly RequirementRecord[],
  declarations: TargetDeclarations | undefined,
  detected: readonly RestorePath[] | undefined,
  singleStore?: { readonly source: string }
): TargetDeclarations | undefined {
  if (detected?.length !== 0) {
    return declarations;
  }
  const existing = declarations?.inapplicable ?? [];
  const supplied = new Set(existing.map(({ recordId }) => recordId));
  const added = records.flatMap((record): DeclaredInapplicability[] => {
    const { trigger } = record;
    if (!(trigger.kind === "core-condition" && needsDeclaredRestorePath(record)) || supplied.has(record.id)) {
      return [];
    }
    const needsSingleStore = REPLICA_OR_UNAVAILABLE_CONDITIONS.has(`${trigger.coreLine}: ${trigger.condition}`);
    if (needsSingleStore && !singleStore) {
      return [];
    }
    return [
      {
        recordId: record.id,
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence: [
          {
            source: "lifecycleDeployment detectedRestorePaths",
            observation:
              "The declared list of restore paths the mechanism detects is empty. Core 1814 binds the restore rules to declared paths only.",
          },
          ...(needsSingleStore && singleStore
            ? [
                {
                  source: "lifecycleDeployment singleStoreNoReplica",
                  observation: `The deployment declares one store and no replica: ${singleStore.source}`,
                },
              ]
            : []),
        ],
      },
    ];
  });
  return added.length > 0 ? { ...declarations, inapplicable: [...existing, ...added] } : declarations;
}
