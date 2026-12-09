// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { AssertionEvidence } from "../../report/result.ts";
import type { ConformanceFamily } from "../family.ts";

interface DeclarationArtifact {
  readonly declaration: unknown;
  /** The exact pre-parse bytes as decoded JSON text, not a reserialization of downloaded JSON. */
  readonly declarationText?: string;
  readonly textOrigin?: "fixture";
}

/** Previously captured, wholly synthetic owner record and independently observed content inputs. */
export interface CapturedSyntheticPeriodRecord {
  /** The fixture producer's separately captured constituent times, retained in one served data field. */
  readonly content: {
    readonly recordId: string;
    readonly instanceId: string;
    readonly stream: string;
    readonly field: string;
    readonly times: readonly string[];
  };
  readonly declarationVersion: string;
  readonly origin: "synthetic-fixture";
  readonly ownerPage: { readonly status: number; readonly body: unknown };
  readonly sourceId: string;
}

/** A declaration independently read while a fresh synthetic request context offered a derived stream. */
export interface CapturedSyntheticDerivedDeclaration {
  readonly contextId: string;
  readonly declarationRead: { readonly status: number; readonly body: unknown };
  readonly observedDerivedStream: string;
  readonly origin: "synthetic-fixture";
}

/** The parsed declaration under assessment, supplied by its publisher or reviewer. */
export interface SourceArtifactsFamily extends ConformanceFamily<"sourceArtifacts">, DeclarationArtifact {
  /**
   * The protected-resource identifier the authorization server already accepted for this resource, read from the
   * AS's own resource configuration. A declaration cannot show it, so a target supplies it for the provider-native
   * binding check (Core line 936).
   */
  readonly acceptedResourceIdentifier?: string;
  /** Read both forms from a single snapshot, when the adapter can supply one. */
  captureArtifact?: (includeText: boolean) => DeclarationArtifact;
  /** Independently completed declaration reads from contrasting synthetic contexts. */
  readonly observedDerivedDeclarations?: readonly CapturedSyntheticDerivedDeclaration[];
  /** Field names observed independently on the source platform (Core 4.8-1). */
  /** Complete offline owner-page and producer captures, bound to this declaration revision. */
  readonly observedPeriodRecords?: readonly CapturedSyntheticPeriodRecord[];
  readonly platformFieldNames?: readonly string[];
}

type TextCapture =
  | { readonly kind: "matched"; readonly text: string; readonly origin?: "fixture" }
  | { readonly kind: "missing" | "invalid-json" | "different-declaration" | "not-requested" };

/** Capture only the inputs a check can consume. This family has no HTTP exchange. */
export function captureSourceArtifact(family: SourceArtifactsFamily, includeText: boolean) {
  const artifact = family.captureArtifact?.(includeText) ?? family;
  const { declaration } = artifact;
  const text = includeText ? artifact.declarationText : undefined;
  let textCapture: TextCapture = { kind: includeText ? "missing" : "not-requested" };
  if (text !== undefined) {
    try {
      textCapture = isDeepStrictEqual(JSON.parse(text), declaration)
        ? { kind: "matched", text, ...(artifact.textOrigin === undefined ? {} : { origin: artifact.textOrigin }) }
        : { kind: "different-declaration" };
    } catch {
      textCapture = { kind: "invalid-json" };
    }
  }
  return { declaration, text: textCapture };
}

export function declarationTextMissingInput(text: TextCapture): string {
  switch (text.kind) {
    case "different-declaration":
      return "The declaration text as published: the supplied text decodes to a different declaration";
    case "invalid-json":
      return "The declaration text as published: the supplied text does not decode as JSON";
    default:
      return "The declaration text as published: a parsed declaration cannot show a key repeated exactly";
  }
}

const FINDINGS = {
  violation: "violation present",
  inapplicable: "governed member absent",
  ok: "no violation observed",
} as const;

/** Evidence for an actual semantic read; never serialize the artifact or any of its keys or values. */
export function sourceArtifactEvidence(
  recordId: SourceArtifactFault,
  finding: keyof typeof FINDINGS,
  textFinding?: { readonly repeated: boolean; readonly origin?: "fixture" }
): readonly [AssertionEvidence] {
  const description = FINDINGS[finding];
  return [
    textFinding === undefined
      ? { source: "Captured declaration object", observation: `${recordId}: ${description}.` }
      : {
          source:
            textFinding.origin === "fixture"
              ? "Captured declaration object and matching fixture JSON text"
              : "Captured declaration object and matching supplied JSON text",
          observation: `${recordId}: ${description}; exact repeated language key present: ${textFinding.repeated}.`,
        },
  ];
}

/** One requirement id per calibrated declaration check. */
export const SOURCE_ARTIFACT_FAULTS = [
  "4.6-3",
  "4.6-4",
  "5.3-3",
  "5.R798-1",
  "5.R798-3",
  "5.R798-4",
  "5.3-2",
  "5.3-5",
  "5.4-1",
  "5.4-4-sd",
  "5.5-1",
  "5.5-2",
  "5.5-3",
  "5.5-6",
  "5.L856-1",
  "5.R875-1",
  "5.R875-2",
  "5.8-1",
] as const;
export type SourceArtifactFault = (typeof SOURCE_ARTIFACT_FAULTS)[number];
/** Faults that also require independently supplied target evidence. */
export const SOURCE_ARTIFACT_PLATFORM_FAULTS = ["4.8-1"] as const;
export type SourceArtifactPlatformFault = (typeof SOURCE_ARTIFACT_PLATFORM_FAULTS)[number];
export type SourceArtifactStandIn = SourceArtifactsFamily & {
  fault: (id?: SourceArtifactFault | SourceArtifactPlatformFault) => void;
};

/**
 * Additional required clauses a single edit breaks. A fault also fails its own
 * case unless it demonstrates malformed input under a MAY observation rather
 * than a duty; the nullable-type fault fails only the mandatory type check.
 */
export const SOURCE_ARTIFACT_ALSO_FAILS: Readonly<
  Partial<Record<SourceArtifactFault, readonly SourceArtifactFault[]>>
> = {
  "5.R798-4": ["5.R798-3"],
  "5.3-2": ["5.5-6"],
  "5.3-5": ["5.R875-1"],
  "5.R875-2": ["5.R875-1"],
};
