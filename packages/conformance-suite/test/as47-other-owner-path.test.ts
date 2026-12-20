import assert from "node:assert/strict";
import { test } from "node:test";
import { lifecycleSecondOwnerPath } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { otherOwnerSetupProblem } from "../src/harness/seed/other-owner-server.ts";

test("a single-owner kit picks only its isolated second instance, even with a second login declared", () => {
  const single = { ownerSubjects: "single", identities: { secondOwner: {} } } as const;
  assert.equal(lifecycleSecondOwnerPath(single, true), "isolated");
  assert.equal(lifecycleSecondOwnerPath(single, false), "missing-isolated");
  assert.equal(lifecycleSecondOwnerPath({ identities: { secondOwner: {} } }, true), "same-server");
  assert.equal(lifecycleSecondOwnerPath({}, true), "missing-identity");
});

function fixture(port: number, subject?: string): KitRun {
  const base = `https://example.invalid:${port}`;
  return {
    bases: { as: base, rs: base },
    parameters: {
      identities: {
        owner: {
          // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
          subject: "${FIXTURE_OWNER_SUBJECT}",
        },
      },
    },
    secrets: subject ? { FIXTURE_OWNER_SUBJECT: subject } : {},
  } as unknown as KitRun;
}

test("an isolated run with a declared subject cannot reuse the same origin or owner", () => {
  const first = fixture(21001, "inert-primary-owner");
  assert.equal(otherOwnerSetupProblem(first, fixture(21001, "inert-secondary-owner")), "endpoint");
  assert.equal(otherOwnerSetupProblem(first, fixture(21002, "inert-primary-owner")), "subject");
  assert.equal(otherOwnerSetupProblem(first, fixture(21002)), "subject");
  assert.equal(otherOwnerSetupProblem(first, fixture(21002, "inert-secondary-owner")), undefined);
});
