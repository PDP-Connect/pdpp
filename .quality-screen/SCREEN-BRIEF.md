# Screen brief: judge each conformance test itself (read-only)

You review tests in the PDPP conformance suite. You judge the TEST, not the product. Read-only: change no file
except your one output file. Time box: 20 minutes for the whole batch. Do not run the suite, a server or any test.

## Where things are

- Suite root (call it SUITE): `packages/conformance-suite/` in this repository checkout.
- Test source: `SUITE/src/tests/*.ts`; shared family code: `SUITE/src/harness/families/*.ts`, helpers in `SUITE/src/harness/*.ts`.
- Core spec: `SUITE/spec/spec-core.md`. "Core line N" means line N of that file. Read with a line range
  (for example lines N-10 to N+10); never read the whole file (3,254 lines).
- Your batch gives per test: `source` (file:line where the case id appears; follow the code from there to the
  function that decides pass or fail), `coreLines` (Core lines of the requirement records it is linked to),
  `levels` (must, should, may...), `clauses`, sometimes `section9Item` text, and for tests that ran on the
  product Vana, `vana.outcome`, `vana.reason` and, for fails, `vana.recorded` (request -> status, start of body).
  Bodies are shape-redacted (`<string>`, `<redacted>`); that is normal.
- Large files: use grep with line numbers and read ranges around hits. Do not read a 3,000-line file whole.

## For each test, answer four questions

1. Does it check anything Core does not require, or treat a SHOULD or MAY as a MUST? (Examples of this fault:
   exact wording or byte-exact text where Core asks for meaning; whole-object deep equality where Core binds a few
   fields; one status code where Core allows several; first page only where Core allows paging.)
2. On what it checks, can it give a wrong verdict? Name the concrete false pass (a product that breaks the Core
   line and still passes) or false fail (a product that obeys and still fails). Typical faults: a skipped leg
   lets the test pass; an unrelated refusal (wrong field changed, 5xx, 503) is credited as the required refusal;
   a substring scan over serialized JSON; comparing two answers from the same product so both can be wrong
   together; a retry or fallback that replaces the product's first answer; a paged read continued without the
   parameters the cursor is bound to; "no decision" turned into a pass.
3. Does it take from the adapter (the per-product kit) something the product itself must serve? The deciding
   value must come from the product's normal endpoint, page or launcher output in this run, not from what the
   adapter or fixture already knows (seed inventory, declared views, byte lengths the kit computed, a projection
   the kit builds and the test scores).
4. Does it observe through anything other than normal endpoints (test hooks, moved clocks, white-box reads of
   storage, fault injection)?
   Rulings in force: a moved or advanced clock (`advance`, `advanceTo`, setting time) is NOT allowed even as setup:
   answer "yes". Fault injection (`loseHistory`, crash, storage breakage) and white-box reads are "yes" too: such
   duties belong on a signed-statement list, not in a test. Real waiting for a short lifetime the product or request
   sets is fine.

## False passes to look for first (the costly miss)

These three patterns let a broken product pass. Calibration tests where earlier screeners missed them:
- **Truncated scan:** the test concludes "absent" or "not present" from a list, page or scan that may not be complete
  (for example `has_more:false` accepted without checking the scan contained a known record, or a single page read as
  the whole set). Example: `legacy:RS-1/single-record-read` credited a 404 for a held id after a truncated scan.
- **Two absent values compared equal:** a before/after or expected/observed comparison where both sides can be
  missing, null or undefined and still compare equal, so nothing was observed and the test passes. Example:
  `family:AS-51d/authorization-family-frozen-floor-survives-declaration-revision` let two absent introspection
  floors compare equal.
- **Throttle or outage read as success:** a 429, 503, timeout or other non-decision answer is treated as the
  required outcome, or a "successful-looking" branch passes on an unchanged earlier answer. Example:
  `legacy:AS-42/C9-retained-until-accepts-only-three-forms` could pass on an unchanged pre-existing lifecycle answer.
For each test, say in `finding` whether you checked these three, even when the verdict is clean.

## Verdicts

- `clean`: you read the code that decides the outcome, read the Core line, and all four answers are "no".
- `suspect`: at least one answer is "yes". REQUIRED: `file_line` (SUITE-relative file:line of the faulty code),
  `core_line` (number), `core_quote` (exact words copied from spec-core.md at that line, at least 8 words), and
  `finding` (one sentence naming the false pass or false fail, or the extra check). No quote, no finding: if you
  cannot quote the Core line your suspicion rests on, the verdict is `cannot-tell`, not `suspect`.
- `cannot-tell`: you could not follow the deciding code or find the Core text in time. Say in `finding` what is
  missing.

Never decide from the failure text (`vana.reason`) alone. Read the code. For a test that ran on Vana:
- A test that is too strict but PASSED is still a pass on Vana; mark it `suspect` and set `strict_but_passed: true`.
- A FAIL: also say in `fail_supported` whether the recorded exchange plus the quoted Core MUST line show a real
  product fault (`yes`), show a test fault (`no`), or cannot decide (`unclear`, for example no exchange recorded).
  Quote the exchange line you relied on in `exchange_quote`.

## Output

Exactly one JSON object per test, one per line (JSON Lines), in batch order. Fields:

```
{"test": "<id as given>", "verdict": "clean|suspect|cannot-tell", "q1": "no|yes", "q2": "no|yes", "q3": "no|yes",
 "q4": "no|yes", "file_line": "src/tests/x.ts:123" or null, "core_line": 1234 or null, "core_quote": "..." or null,
 "finding": "one sentence", "strict_but_passed": false, "fail_supported": null|"yes"|"no"|"unclear",
 "exchange_quote": null|"...", "decider": "src/tests/x.ts:100-140 (the lines you read that decide pass/fail)"}
```

`decider` is required for every verdict: it proves you read the deciding code. Keep `finding` to one sentence.
