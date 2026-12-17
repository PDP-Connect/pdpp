// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core conditions Vana's authorization server and resource server show to be false, so the duties that depend on
// them are Not applicable rather than Not run. Each entry names the record, the Core line and condition the
// suite planned for it, and two sources: the Core line that makes the feature optional, and the product code (or
// the kit's own worksheet answer) that shows Vana does not offer it. A declaration fills only a record no case
// observed; an observed Pass, Fail or Not applicable stands (suite declared-outcomes.ts).
//
// What is NOT declared here, and why:
//   AS-46a (security revocation)   The suite plans it as an unconditional duty, so it cannot be excused
//                                  (declared-outcomes.ts inapplicabilityProblem). Reported as a suite defect.
//   6.R1032-1 (positive trust)     Vana does hold a positive trust signal, verified domain control
//                                  (packages/core/src/pdpp/client-metadata.ts:148), so the condition is true.
//   RS-11b (continuation binding)  Unconditional in the suite, and Vana does bind cursors to the contract.
//   Legacy AS-23/*, AS-7/positive-registry-trust-is-visible and RS-11/incompatible-list, RS-11/optional-response
//   cases decide no record, so no declaration reaches them.

import type { DeclaredInapplicability } from "@pdpp/conformance-suite";
import { vanaF32Inapplicable } from "./vana-fan-f32.ts";
import { vanaP3Inapplicable } from "./vana-p3-inapplicable.ts";

type Evidence = DeclaredInapplicability["evidence"];

/**
 * These static declarations cite the product's `packages/` tree, as `git rev-parse HEAD:packages` names it. The run
 * applies them only to a build with this exact tree, so a change under `packages/` turns them off and a commit that
 * changes only the conformance kit does not.
 */
export const INAPPLICABILITY_EVIDENCE_PACKAGES_TREE = "9840d8e61cf19c3cb96066da784ce5265d268f5f";

const PS = `personal-server-ts packages tree ${INAPPLICABILITY_EVIDENCE_PACKAGES_TREE.slice(0, 12)}`;

/**
 * The evidence line that cites Vana Account. It names no commit here: `vanaInapplicableFor` writes the commit of the Account
 * tree the run executed (and `scripts/account-reading.mjs` found the files read unchanged), or leaves the line out when no
 * Account was part of the run, or drops the rows when the files read changed.
 */
export const ACCOUNT_SOURCE = "Vana Account at the commit the run executed";

/** What `scripts/account-reading.mjs` found on the Account tree a run executed. */
export interface AccountReading {
  /** The 40-hex commit of that tree. */
  readonly commit: string;
  /** Every Account file the evidence was read in is unchanged. */
  readonly holds: boolean;
}

/** Core 2482, 2492 and the worksheet: one contract, `0.1`, so there is no other contract to select or reject. */
const SINGLE_HTTP_CONTRACT: Evidence = [
  {
    source: "PDPP Core spec-core.md:2482-2492",
    observation:
      "Selecting between HTTP contracts and rejecting a cursor used under another contract arise only for a resource server that serves more than one contract.",
  },
  {
    source: `${PS} packages/core/src/pdpp-version.ts:23-26,65-68`,
    observation:
      "SUPPORTED_PDPP_VERSIONS is [PDPP_VERSION], the single contract `0.1` (\"Exactly one in v0.1.0\"); any other PDPP-Version value is refused with unsupported_version.",
  },
  {
    source: "conformance/vana-personal-server.target.json pics item `multiple-http-contracts`",
    observation: "The worksheet answers `multiple-http-contracts` No (source: explicit).",
  },
];

/** Core 2372 and 2597: signed-URL blob delivery is the optional redirect variant; Vana serves blob bytes directly. */
const NO_SIGNED_BLOB_REDIRECT: Evidence = [
  {
    source: "PDPP Core spec-core.md:2372-2374,2597",
    observation:
      "A signed URL exists only when the resource server answers a blob read with a redirect (HTTP 302); the expiry duties of a redirect's signed URL arise only for a resource server that does so.",
  },
  {
    source: `${PS} packages/core/src/pdpp-http/pdpp-blobs.ts:400-473`,
    observation:
      "The only blob read route (app.get(\"/:blobId\")) answers 200 with the bytes streamed in the response; the file has no redirect response, so no serving path issues a signed URL.",
  },
  {
    source: `${PS} packages/core/src/pdpp-http/pdpp-blobs.ts:478-487`,
    observation:
      "placeholderSignedBlobRedirectTarget is documented as not a real signed-URL service and \"not wired into any route\".",
  },
  {
    source: "conformance/vana-personal-server.target.json",
    observation: "The worksheet answers `signed-blob-redirect` No (source: explicit); this corroborates, it is not the evidence.",
  },
];

const ROW = (recordId: string, coreLine: number, condition: string, evidence: Evidence): DeclaredInapplicability => ({
  recordId,
  condition: { coreLine, condition },
  evidence,
});

/** The conditions below are the record's own, word for word; the suite refuses a declaration that differs. */
export const vanaInapplicable: readonly DeclaredInapplicability[] = [
  ROW(
    "8.17-8",
    2482,
    "merely because a later document or another HTTP contract becomes available",
    SINGLE_HTTP_CONTRACT
  ),
  ROW("8.17-18", 2492, "use under another contract", SINGLE_HTTP_CONTRACT),
  ROW("RS-18c", 2597, "a redirect's signed URL", NO_SIGNED_BLOB_REDIRECT),
  ROW("RS-18d", 2597, "a redirect's signed URL", NO_SIGNED_BLOB_REDIRECT),
];

/**
 * Statements of evidence that no code anywhere mentions something cannot be checked by comparing the files a row cites,
 * because the code that would make them false is in files no row cites. Each is checked against the current tree
 * (`git grep` of the pattern under `paths`, without `exclude` and without tests); a hit makes the rows it names stale.
 */
export interface StaticRowAbsence {
  readonly rows: readonly string[];
  readonly claim: string;
  readonly pattern: string;
  readonly paths: readonly string[];
  readonly exclude?: readonly string[];
}

export const STATIC_ROW_ABSENCES: readonly StaticRowAbsence[] = [];

/**
 * Every static "does not apply" row the kit declares: this module's, slice f32's and packet P3's. All cite lines of the
 * one pinned tree, and all pass through the same check (scripts/repin-static-rows.mjs) and the same gate below, so no
 * row applies on a build whose cited lines it has not been read against.
 */
export const vanaStaticRows: readonly DeclaredInapplicability[] = [...vanaInapplicable, ...vanaF32Inapplicable, ...vanaP3Inapplicable];

/**
 * Rows whose cited product file changed since an earlier pin. `scripts/repin-static-rows.mjs` writes this list when it
 * moves the pin: the rows that still hold keep their force on the new tree, and these stay out of the run until a person
 * re-reads the changed file, fixes the row and removes its id here. One stale row must not switch off the others.
 */
export const HELD_BACK_ROW_IDS: readonly string[] = ["RS-18c","RS-18d"];

/**
 * The rows apply to a build whose `packages/` tree is the one they cite (`PDPP_VANA_TARGET_PACKAGES_TREE`), or to another
 * built tree on which the launcher read them again: `holding` is `PDPP_VANA_STATIC_ROWS_HOLD`, "<tree> <id,id,...>", the
 * last line of `scripts/repin-static-rows.mjs --holding` run on the build. A row listed there for this exact tree still
 * reads true on it (every line it cites is unchanged and the code it says is absent is still absent), and its evidence
 * says so.
 */
export function vanaInapplicableFor(
  builtPackagesTree: string | undefined,
  holding?: string,
  account?: AccountReading
): readonly DeclaredInapplicability[] {
  return withAccountReading(productRowsFor(builtPackagesTree, holding), account);
}

/** The rows the packages tree allows, with the Account line as written in the module. */
function productRowsFor(builtPackagesTree: string | undefined, holding: string | undefined): readonly DeclaredInapplicability[] {
  const unheld = vanaStaticRows.filter(({ recordId }) => !HELD_BACK_ROW_IDS.includes(recordId));
  if (!builtPackagesTree) return [];
  if (builtPackagesTree === INAPPLICABILITY_EVIDENCE_PACKAGES_TREE) return unheld;
  const [tree, ids = ""] = (holding ?? "").trim().split(/\s+/);
  if (tree !== builtPackagesTree) return [];
  const holds = new Set(ids.split(",").filter(Boolean));
  return unheld
    .filter(({ recordId }) => holds.has(recordId))
    .map((row) => ({
      ...row,
      evidence: [
        ...row.evidence,
        {
          source: `personal-server-ts packages tree ${builtPackagesTree.slice(0, 12)} (the build under assessment)`,
          observation: `Read again on this build by conformance/scripts/repin-static-rows.mjs --holding: every product line this row cites reads the same as in packages tree ${INAPPLICABILITY_EVIDENCE_PACKAGES_TREE.slice(0, 12)}, and the code the rows say is absent is still absent.`,
        },
      ],
    }));
}

/**
 * Settles the Account line of each row. No reading (the run had no Account in front of the Personal Server): the line goes,
 * because nothing about Account was measured. A reading that does not hold: the rows that cite Account stay out, until a
 * person reads the changed files again (scripts/account-reading.mjs). A reading that holds: the line cites the commit of
 * the Account tree the run executed.
 */
function withAccountReading(rows: readonly DeclaredInapplicability[], account: AccountReading | undefined): readonly DeclaredInapplicability[] {
  const cites = (row: DeclaredInapplicability) => row.evidence.some(({ source }) => source === ACCOUNT_SOURCE);
  if (account?.holds && !/^[0-9a-f]{40}$/.test(account.commit)) throw new Error("An Account reading names a full 40-hex commit.");
  return rows.flatMap((row): DeclaredInapplicability[] => {
    if (!cites(row)) return [row];
    if (account && !account.holds) return [];
    const evidence = row.evidence.flatMap((line) =>
          line.source !== ACCOUNT_SOURCE
            ? [line]
            : account
              ? [
                  {
                    ...line,
                    source: `Vana Account at commit ${account.commit.slice(0, 12)} (the Account tree this run executed; every file read for this row is unchanged there)`,
                  },
                ]
              : []
    );
    const [first, ...rest] = evidence;
    return first ? [{ ...row, evidence: [first, ...rest] }] : [];
  });
}
