// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// UU API's test-mode catalog source, as the suite's own fixture needs it.
//
// The isolated-reader cases hand UU API a grant for the suite's fixture source (`SOURCE`, the stream `STREAM`, the
// fields `id` and `title`), and UU API accepts a grant only for a source its catalog names. UU API's test catalog
// (`UU_PDPP_TEST_CATALOG_SOURCE`, a local and e2e switch of the UU API build under test) names one fixture source for
// exactly this. The launcher sets the same value for UU API and for the suite; the suite uses it only when it equals the
// fixture, so a catalog that differs fails here by name and never reaches a case.

import { PreconditionFailed } from "../harness/adapter.ts";
import { OTHER_STREAM } from "../tests/client-read-decisions.ts";
import { SOURCE, STREAM, TARGET_STREAM } from "../tests/client-records.ts";
import type { TestCatalogSource } from "./uu-api-authorize.ts";

export const TEST_CATALOG_VARIABLE = "UU_PDPP_TEST_CATALOG_SOURCE";

/** What to set `UU_PDPP_TEST_CATALOG_SOURCE` to, for UU API and for the suite. */
export const SUITE_TEST_CATALOG_SOURCE: TestCatalogSource & { readonly name: string } = {
  name: "Fixture",
  source: "fixture",
  sourceUri: SOURCE,
  streams: [
    { fields: ["id", "title", "target"], name: STREAM },
    { fields: ["id", "title"], name: OTHER_STREAM },
    { fields: ["id"], name: TARGET_STREAM },
  ],
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The test catalog source named by the variable's value, or undefined when it is unset. A value that is not the suite's
 * fixture source is refused with the difference named: UU API would then accept grants the cases do not issue.
 */
export function parseTestCatalog(value: string | undefined): TestCatalogSource | undefined {
  if (value === undefined || value === "") {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new PreconditionFailed(`${TEST_CATALOG_VARIABLE} as JSON: the value is not JSON.`, { cause: error });
  }
  const listed = Array.isArray(parsed) ? parsed : [parsed];
  const found = listed.find((row) => isObject(row) && row.sourceUri === SOURCE);
  if (!isObject(found)) {
    throw new PreconditionFailed(
      `${TEST_CATALOG_VARIABLE} naming the suite's fixture source ${SOURCE}: no source in the value has that URI.`
    );
  }
  const streams = Array.isArray(found.streams) ? found.streams.filter(isObject) : [];
  const complete = SUITE_TEST_CATALOG_SOURCE.streams.every((wanted) => {
    const fields = streams.find((candidate) => candidate.name === wanted.name)?.fields;
    return Array.isArray(fields) && wanted.fields.every((field) => fields.includes(field));
  });
  if (typeof found.source !== "string" || !complete) {
    throw new PreconditionFailed(
      `${TEST_CATALOG_VARIABLE} naming the streams ${SUITE_TEST_CATALOG_SOURCE.streams.map(({ name }) => name).join(", ")} with the fields the suite's fixture source has them.`
    );
  }
  return { source: found.source, sourceUri: SOURCE, streams: SUITE_TEST_CATALOG_SOURCE.streams };
}
