import assert from "node:assert/strict";
import { test } from "node:test";
import { secondRunOf } from "../src/harness/families/flip-auth-privacy.ts";
import { ownerPageInputs } from "../src/harness/browser/flip-pages-owner-browser.ts";
import { keySigner } from "../src/harness/browser/flip-pages-key-signer.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const KEY_A = `0x${"11".repeat(32)}`;
const KEY_B = `0x${"22".repeat(32)}`;

test("the second instance's run signs for that instance's owner, not the first instance's", () => {
  const base = runFor("http://127.0.0.1:1");
  const run = {
    ...base,
    secrets: { OWNER_SIGNER_KEY: KEY_A },
    signer: keySigner(KEY_A),
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters: { ...base.parameters, launcher: { envNames: ["OWNER_SIGNER_KEY"] }, identities: { owner: { signerKey: "${OWNER_SIGNER_KEY}" } } },
  } as unknown as KitRun;
  const second = secondRunOf(run, { values: { as: "http://127.0.0.1:2", rs: "http://127.0.0.1:2", OWNER_SIGNER_KEY: KEY_B } } as never);
  const first = ownerPageInputs(run);
  const other = ownerPageInputs(second);
  assert.equal(second.signer?.account, keySigner(KEY_B).account, "the run carries the signer the journey installs");
  assert.equal(first.kind, "inputs");
  assert.equal(other.kind, "inputs");
  assert.equal(other.kind === "inputs" && other.signer?.account, keySigner(KEY_B).account);
  assert.notEqual(other.kind === "inputs" && other.signer?.account, first.kind === "inputs" && first.signer?.account);
});
