// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Metadata } from "next";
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
      <PdppConceptDoc>
        <header className="mb-12 flex flex-col items-start gap-4">
          <Text as="p" color="primary" family="mono" size="stamp">
            PDPP Core · Developer preview
          </Text>
          <Text as="h1" size="display">
            Test your PDPP implementation
          </Text>
          <Text as="p" className="max-w-[54ch]" size="lede">
            Find the checks that apply, run them against a test deployment, and follow a failure back to the protocol.
          </Text>
          <nav aria-label="Get started" className="mt-2 flex flex-wrap gap-3">
            <a className="bg-primary text-primary-foreground rounded-md px-4 py-2 font-medium" href="#test">
              Test my implementation
            </a>
            <a className="border-border rounded-md border px-4 py-2 font-medium" href="#demo">
              See how it works
            </a>
          </nav>
        </header>
        <ConformanceWorkbench data={data satisfies ConformancePageData} />
      </PdppConceptDoc>
    </PdppConceptPage>
  );
}
