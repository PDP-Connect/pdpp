// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { executeRecordDetail, RecordDetailVisibilityError } from "./index.ts";

test("owner request for an undeclared stream returns not_found before reading a record", async () => {
  let recordReaderCalls = 0;
  await assert.rejects(
    executeRecordDetail(
      { actor: { kind: "owner", subject_id: "owner-1" }, recordId: "record-1", streamName: "missing" },
      {
        decorateRecord: (record) => record,
        getGrant: () => ({ streams: [] }),
        getManifest: () => ({ streams: [{ name: "present" }] }),
        getRecord: () => {
          recordReaderCalls += 1;
          return Promise.reject(new Error("getRecord must not be called for an undeclared stream"));
        },
        getSourceDescriptor: () => ({ id: "source-1", kind: "connector" }),
        validateRequestFields: () => assert.fail("field validation must not run for an undeclared stream"),
      }
    ),
    (error: unknown) =>
      error instanceof RecordDetailVisibilityError &&
      error.code === "not_found" &&
      error.message === "Stream 'missing' not found"
  );
  assert.equal(recordReaderCalls, 0);
});
