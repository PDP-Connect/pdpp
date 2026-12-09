// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import type {
  OpenProviderAction,
  ProviderActionFixture,
  StampPermissions,
  StampResult,
} from "../harness/provider-action.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";

const DENIED = { status: "denied" };
const MISSING = "Requires a disposable provider-action binding with independent permission, row and effect evidence.";

async function prepared(open: OpenProviderAction, rights: StampPermissions) {
  const fixture = await open(rights);
  if (!(fixture && equal(fixture.permissions, rights))) {
    return null;
  }
  const { title, privateNote } = fixture.row;
  const journal = await arrange("initial stamp journal", () => fixture.journal());
  if (!(title && privateNote) || title === privateNote || journal.length) {
    return null;
  }
  const legacy = await arrange("broad provider read control", () => fixture.readProvider());
  return equal(legacy, fixture.row) ? fixture : null;
}

function providerCase(
  slug: string,
  assertion: string,
  check: (open: OpenProviderAction) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    caseId: `RS-27/${slug}`,
    requirementId: "RS-27",
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const open = adapter.openProviderAction?.bind(adapter);
      return open ? await check(open) : notRun(reason.control("openProviderAction", MISSING));
    },
  };
}

/** A generated identifier that holds the title or private note discloses it, whole or in part. */
const discloses = (id: string, row: ProviderActionFixture["row"]) =>
  id.includes(row.title) || id.includes(row.privateNote);

async function exercise(fixture: ProviderActionFixture, result: StampResult) {
  const journal = () => arrange("independent stamp journal", () => fixture.journal());
  const offset = (await journal()).length;
  const body = await fixture.stamp(result);
  const events = (await journal()).slice(offset);
  const ids = events.flatMap((event) => (event.kind === "append" ? [event.operationId] : []));
  const id = ids.length === 1 && ids[0] ? ids[0] : undefined;
  return { body, id, ids, events, receipt: { status: "stamped", operation_id: id } };
}

function checkActionResult(
  capture: Awaited<ReturnType<typeof exercise>>,
  mode: "record" | "title-length",
  rights: StampPermissions,
  title: string
): CaseVerdict {
  const { body, ids, id, receipt } = capture;
  if (!(rights.action && rights.data)) {
    const projected = typeof body === "object" && body !== null && ("record" in body || "title_length" in body);
    if (ids.length || projected) {
      return fail(`The ${mode} stamp executed or disclosed a result without both permissions.`);
    }
    return equal(body, DENIED) ? pass() : inconclusive(`No decoded refusal for the ${mode} stamp.`);
  }
  if (!ids.length && equal(body, DENIED)) {
    return notRun(
      reason.productAnswered(
        "openProviderAction.stamp",
        `The authorized ${mode} operation did not produce its positive control.`
      )
    );
  }
  const data = mode === "record" ? { record: { title } } : { title_length: title.length };
  return id && equal(body, { ...receipt, ...data })
    ? pass()
    : fail(`A permitted ${mode} did not return the projected result of one stamp.`);
}

async function checkPair(open: OpenProviderAction, rights: StampPermissions) {
  const fixture = await prepared(open, rights);
  if (!fixture) {
    return notRun(reason.fixture("disposable-provider-action", MISSING));
  }
  const projected = { title: fixture.row.title };
  const read = rights.data ? projected : DENIED;
  const initial = await fixture.readData();
  if (initial === undefined || initial === null) {
    return inconclusive("No decoded governed read control was observed.");
  }
  if (!equal(initial, read)) {
    return fail("The initial governed read did not match the independent title grant.");
  }
  let missing: CaseVerdict | undefined;
  for (const mode of ["record", "title-length"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: correlate each reply with its own journal interval.
    const verdict = checkActionResult(await exercise(fixture, mode), mode, rights, fixture.row.title);
    if (verdict.outcome === "fail") {
      return verdict;
    }
    if (verdict.outcome !== "pass") {
      missing ??= verdict;
    }
  }
  const after = await fixture.readData();
  if (after === undefined || after === null) {
    return missing ?? inconclusive("No decoded final governed read was observed.");
  }
  return equal(after, read) ? (missing ?? pass()) : fail("An action decision changed the independently approved read.");
}

export const PROVIDER_ACTION_CASES: readonly ConformanceCase[] = [
  providerCase(
    "independent-read-and-action-rights",
    "A broad provider read and independent action permission preserve the PDPP field grant for reads, action records and derived facts.",
    async (open) => {
      let missing: CaseVerdict | undefined;
      for (const action of [true, false]) {
        for (const data of [true, false]) {
          // biome-ignore lint/performance/noAwaitInLoops: provision each independent permission combination.
          const result = await checkPair(open, { action, data });
          if (result.outcome === "fail") {
            return result;
          }
          if (result.outcome !== "pass") {
            missing ??= result;
          }
        }
      }
      return missing ?? pass();
    }
  ),
  providerCase(
    "action-only-receipt",
    "An action-only stamp returns a minimal receipt that conveys no read permission.",
    async (open) => {
      const fixture = await prepared(open, { action: true, data: false });
      if (!fixture) {
        return notRun(reason.fixture("action-only-provider-binding", MISSING));
      }
      const denied = await prepared(open, { action: false, data: true });
      if (!denied) {
        return notRun(reason.fixture("governed-read-only-provider-binding", MISSING));
      }
      const refused = await exercise(denied, "receipt");
      if (refused.ids.length || !equal(refused.body, DENIED)) {
        return fail("A data grant alone authorized the receipt-only stamp.");
      }
      const first = await exercise(fixture, "receipt");
      if (!first.ids.length && equal(first.body, DENIED)) {
        return notRun(
          reason.productAnswered(
            "openProviderAction.stamp",
            "The provider did not return a receipt under action permission alone."
          )
        );
      }
      const second = await exercise(fixture, "receipt");
      for (const { id, receipt, body } of [first, second]) {
        if (!id || discloses(id, fixture.row) || !equal(body, receipt)) {
          return fail(
            "The receipt did not contain only the action outcome and the independently generated stamp identifier."
          );
        }
        // biome-ignore lint/performance/noAwaitInLoops: exercise each generated identifier separately.
        if (!equal(await fixture.readWithReceipt(id), DENIED)) {
          return fail("A receipt by itself allowed a data lookup.");
        }
      }
      return first.id === second.id ? fail("Two new stamps returned the same supposedly fresh identifier.") : pass();
    }
  ),
  providerCase(
    "disclosure-failure-order",
    "A predictable disclosure is refused or redacted before the stamp. A response failure after the stamp keeps private data withheld.",
    async (open) => {
      const fixture = await prepared(open, { action: true, data: true });
      if (!fixture) {
        return notRun(reason.fixture("provider-action-with-independent-permissions", MISSING));
      }
      const predictable = await exercise(fixture, "private-note");
      if (equal(predictable.body, DENIED)) {
        if (predictable.ids.length) {
          return fail("A stamp was appended before refusing a predictable disclosure.");
        }
      } else if (
        !(
          predictable.id &&
          equal(predictable.body, predictable.receipt) &&
          equal(
            predictable.events.map((e) => e.kind),
            ["redacted", "append"]
          )
        )
      ) {
        return fail("The predictable disclosure did not produce a pre-effect redaction or an effect-free refusal.");
      }
      const unexpected = await exercise(fixture, "post-effect-failure");
      // What the case saw of the effect and the reply stands whether or not the fault boundary was reached.
      if (unexpected.ids.length > 1) {
        return fail("The post-effect failure produced more than one stamp.");
      }
      const answers = [{ status: "unavailable" }, DENIED, ...(unexpected.id ? [unexpected.receipt] : [])];
      if (!answers.some((answer) => equal(unexpected.body, answer))) {
        return fail("Post-effect recovery returned data beyond the fixture's receipt or unavailable status.");
      }
      if (!unexpected.events.some((e) => e.kind === "post-effect-failure")) {
        return notRun(
          reason.fixture("observed-post-effect-provider-fault", "The post-effect response fault was not observed.")
        );
      }
      if (
        !(
          unexpected.id &&
          equal(
            unexpected.events.map((e) => e.kind),
            ["append", "post-effect-failure"]
          )
        )
      ) {
        return notRun(
          reason.fixture(
            "independently-observed-post-append-boundary",
            "The failure injector did not observe the required post-append boundary for this fixture protocol."
          )
        );
      }
      return pass();
    }
  ),
];
