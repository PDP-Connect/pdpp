// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Metadata } from "next";
import Link from "next/link";
import { PdppConceptDoc, PdppConceptPage } from "@/components/layout/concept-page.tsx";
import { Text } from "@/components/typography/text.tsx";
import data from "@/generated/conformance.json" with { type: "json" };
import type { ConformancePageData } from "./data.ts";
import { ConformanceWorkbench } from "./workbench.tsx";

export const metadata: Metadata = {
  title: "Conformance - PDPP",
  description: "Choose a PDPP test plan, run the suite against your implementation, and inspect the evidence.",
  alternates: { canonical: "/conformance" },
};

export default function Page() {
  return (
    <PdppConceptPage>
      <PdppConceptDoc className="mx-auto w-full max-w-[52rem]">
        <header className="mb-5 flex flex-col items-start gap-3">
          <Text as="h1" size="display">
            Test your PDPP implementation
          </Text>
          <Text as="p" className="max-w-[54ch]" size="lede">
            Run the PDPP Core v0.1.0 checks against your implementation and inspect the evidence.
          </Text>
        </header>
        <Link className="mb-6 inline-block text-sm" href="/conformance/review">
          Review results and release evidence
        </Link>
        <ConformanceWorkbench data={data satisfies ConformancePageData} />
      </PdppConceptDoc>
    </PdppConceptPage>
  );
}
