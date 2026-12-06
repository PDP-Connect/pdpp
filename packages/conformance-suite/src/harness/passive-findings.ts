// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Result vocabulary shared by the passive operator-evidence verifiers.
//
// `violated` means the operator's own records contradict the requirement while
// every control worked. Anything the records cannot settle is `unobserved`. An
// artifact that cannot be used at all is a problem. Neither of the last two
// ever earns credit.

export type FindingState = "verified" | "violated" | "unobserved";

export interface Finding {
  readonly detail: string;
  readonly facet: string;
  readonly state: FindingState;
}

export interface Evaluation {
  readonly findings: readonly Finding[];
  /** The artifact cannot be used at all. Any entry leaves the case unverified. */
  readonly problems: readonly string[];
}

export const verified = (facet: string, detail: string): Finding => ({ facet, detail, state: "verified" });
export const violated = (facet: string, detail: string): Finding => ({ facet, detail, state: "violated" });
export const unobserved = (facet: string, detail: string): Finding => ({ facet, detail, state: "unobserved" });

/**
 * A violation only counts when the controls around it worked (see the evidence
 * decision table: "with working controls, the captured observation contradicts
 * a requirement"). When a control is unobserved, a violated finding is kept as
 * an unobserved one that names what was seen.
 */
export function settle(
  controls: readonly Finding[],
  checks: readonly Finding[],
  controlDependencies?: Readonly<Record<string, readonly string[]>>
): readonly Finding[] {
  const controlsByFacet = new Map(controls.map((finding) => [finding.facet, finding]));
  return [
    ...controls,
    ...checks.map((finding) => {
      const required = controlDependencies?.[finding.facet] ?? controls.map(({ facet }) => facet);
      const unavailable = required.find((facet) => controlsByFacet.get(facet)?.state !== "verified");
      return finding.state !== "unobserved" && unavailable
        ? unobserved(
            finding.facet,
            `Control ${unavailable} did not hold, so this is not credited as a violation. ${finding.detail}`
          )
        : finding;
    }),
  ];
}
