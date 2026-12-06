// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Metadata } from "next";
import Link from "next/link";
import { PdppConceptDoc, PdppConceptPage } from "@/components/layout/concept-page.tsx";
import { Text } from "@/components/typography/text.tsx";
import generatedData from "@/generated/conformance.json" with { type: "json" };
import type { ConformancePageData } from "../data.ts";

export const metadata: Metadata = {
  title: "Review conformance evidence - PDPP",
  description: "Read PDPP test results, prepare a reproducible release assessment and review a conformance claim.",
};

const results = [
  ["Passed", "The observations met the check’s expectations. Keep the result with the tested build."],
  ["Failed", "The check found a mismatch or hit an unexpected error. Inspect the detail, resolve it and rerun."],
  ["Skipped", "A prerequisite was missing. Supply the fixture, configuration or evidence and rerun."],
  [
    "Unsupported",
    "The target did not declare the capability a case depends on. Verify whether the requirement applies.",
  ],
  [
    "Not tested",
    "The report contains no usable observation for the check. Run it or collect the evidence its procedure requires.",
  ],
  ["Advisory", "A result for guidance. Use the linked requirement to determine what is mandatory."],
];
const root = "https://github.com/PDP-Connect/pdpp";
const data: ConformancePageData = generatedData;
const suiteGuide = data.runnerArchive
  ? `${data.runnerArchive.path}/REVIEW.md`
  : `${root}/blob/${data.revision}/packages/conformance-suite/REVIEW.md`;
const spec = `${root}/blob/${data.spec.revision}/spec-core.md#conformance`;

export default function ReviewPage() {
  return (
    <PdppConceptPage>
      <PdppConceptDoc className="mx-auto w-full max-w-[52rem]">
        <header className="mb-10 flex flex-col gap-3">
          <Link className="self-start text-sm" href="/conformance">
            Conformance workbench
          </Link>
          <Text as="h1" size="display">
            Review conformance evidence
          </Text>
          <Text as="p" className="max-w-[54ch]" size="lede">
            See what a run proved, what still needs evidence and what another reviewer needs to reproduce it.
          </Text>
        </header>

        <section className="mb-10 scroll-mt-24" id="results">
          <Text as="h2" size="title">
            Read a result
          </Text>
          <dl className="border-border divide-border mt-4 divide-y border-y text-sm">
            {results.map(([label, description]) => (
              <div className="grid gap-1 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4" key={label}>
                <dt className="font-semibold">{label}</dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm">
            A required check with missing evidence stays open. Use <strong>Not applicable</strong> only when the
            requirement is conditional and the release evidence establishes that the condition is absent.
          </p>
          <details className="mt-4 scroll-mt-24 text-sm" id="connector-results" open>
            <summary className="cursor-pointer font-medium">Connector fixture reports</summary>
            <p className="mt-2">
              <strong>Needs evidence</strong> means the result is undetermined. <strong>Partial evidence</strong> means
              the check has some evidence and remains open. The catalog counts required fixture checks for the exact
              signed release. A deployed Source assessment separately checks the declaration and the records it serves.
            </p>
          </details>
        </section>

        <section className="scroll-mt-24" id="release">
          <Text as="h2" size="title">
            Prepare a release claim
          </Text>
          <ol className="mt-4 list-decimal space-y-4 pl-5 text-sm">
            <li>
              <strong>Define the scope.</strong> Name the product release, deployed configuration, PDPP Core version,
              roles and any claimed profiles. Link to <a href={spec}>Core §9</a>.
            </li>
            <li>
              <strong>Run and review the full role.</strong> Resolve failed cases and fill gaps in applicable
              requirements. Attach a <a href={suiteGuide}>review packet</a> where the evidence procedure calls for one.
              Document each conditional requirement found inapplicable.
            </li>
            <li>
              <strong>Give a second reviewer a reproducible run.</strong> Pair the shareable report with the exact
              runner, build and fixture manifests, synthetic data, rerun steps and review artifacts. Use the workbench
              to load the report and reproduce its cases. Record the reviewer’s findings for the release.
            </li>
            <li>
              <strong>Publish the scoped result.</strong> Link the claim to the reviewed evidence. Registered and
              Verified status each require a matching entry in the{" "}
              <Link href="/register/index.json">programme register</Link>.
            </li>
          </ol>
        </section>
      </PdppConceptDoc>
    </PdppConceptPage>
  );
}
