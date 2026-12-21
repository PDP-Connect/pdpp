# The observation-to-verdict boundary

1. **Fail** an attributable decoded contradiction, even if a later precondition
   or independent witness is unavailable. Use a typed observed failure or a
   per-assertion evidence recorder; never throw a generic setup error to express
   an already established violation.
2. **Pass** means every tested example passed. Each case needs a decoded
   decision on the planned predicate, with same-operation controls and
   attributable evidence. A duty sampled on examples can pass when the
   report names the cases and recorded observations under **Tested on**.
   A distinct unchecked part or a required maker statement still needs its own
   evidence.
3. **Not run, Inconclusive or Error** when transport or evidence did not decide the predicate.
   Name the missing witness; distinguish target evidence from a harness error.
   **Not run** needs something first (a control, an input, a fixture or a review) and the typed reason names it.
   **Inconclusive** ran and did not decide; run it again. **Error** means the suite or the adapter broke, or the suite
   owes another case for the record.
4. **Not applicable** requires evidence that the named locked Core condition
   does not apply. An adapter flag, missing route or unsupported guess is not
   independent evidence. Report the condition and evidence.
5. **Warning** is a SHOULD-level departure. It never blocks a claim. A Fail contribution
   against a SHOULD or SHOULD NOT record becomes a Warning with the reason `should-departure`.
6. **A Fail against a MAY or a plain statement is an Error.** Those records cannot themselves be broken. The
   observation is real, so the record reads `error` with reason `suite-error`, and the text names the governing
   MUST record to file it under. Exit code 2 follows, not 1.
7. **Attested (maker statement)** in the summary table counts selected not-run records closed by an accepted signed maker statement, split into reviewed and not reviewed; it is neither a pass nor Not measured, and attested records are excluded from the ranked unmeasured-cause list. An open statement slot with no accepted statement remains Not measured with its input reason.
8. **Uncovered** is not a verdict. It says that no case in this suite release decides the record. It never reads as
   a pass, and it blocks the run from claiming that every applicable MUST was tested.

## One vocabulary in every file

`report.json`, `requirements.json`, `report.md` and `assessment.json` use the same six verdicts: `pass`, `warning`,
`fail`, `inconclusive`, `not-run` and `error`. Each verdict other than Pass carries a typed reason. A reason is a code
that says who acts, such as `control:<operation>`, `input:<name>`, `fixture:<name>`, `blocked-by:<record>`,
`should-departure`, `adapter-error` or `suite-error`, and a line of suite-authored text. A published case carries its
reason and no private detail. Roll-ups of cases (a numbered item, a clause, a scenario assertion) take the most severe
of their cases in one order: Not applicable, Pass, Warning, Uncovered, Inconclusive, Not run, Error, Fail.

Each of the three JSON files states one result for each record, and the results are equal. The design record is
[the result model](design/result-model.md).

“Testing cannot guarantee conformance to a specification since it detects
errors rather than their absence.” [ISO/IEC 9646-1 / ITU-T X.290](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I!!PDF-E&type=items)

## Publication boundary

The four views in an evidence pack's `public/` folder permit suite-authored text, HTTP status numbers, suite-built request URLs and paths,
and product error codes only when they match the registered-code shape. A protocol header or metadata value may be printed only when it is
at most 128 printable ASCII characters and contains no quotes or backslash. Otherwise describe its class or length without quoting it.

Do not copy request or response bodies (including slices), raw product redirects, rendered page text or captured labels, free-text fields
such as an error description or reason, raw caught error messages, or launcher, collector, or child stdout/stderr into a public view.
Keep exact material in private evidence when a private sink already exists; otherwise omit it. Signed maker statements submitted for
publication are the explicit exception. Keep the surrounding run folder and `private/` with the team. Credential redaction still applies.

## Decode before judging

| Reply class            | Boundary                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2xx                    | Ask the operation decoder to validate the success body, or the specifically defined empty success (Core 2341–2345 owner DELETE). A decoded body that contradicts the predicate is Fail. A well-formed body for a different operation proves nothing.                                                                                                     |
| 3xx                    | Generally unobserved. Only an operation with a defined redirect contract can decide, such as a signed blob delivery bound to the applicable request and verified delivery evidence. Do not follow arbitrary redirects as proof of success.                                                                                                               |
| 4xx                    | Count only a refusal attributable to this operation's required error contract (Core error table 2425–2432 and the operation's own rule). Preserve a decoded wrong code or enum as contradictory. Auth, rate or proxy outcomes can fail to reach the predicate. 408 is the suite's transport convention; 429 is rate-limited (Core 2431), not a decision. |
| 5xx/status unavailable | No protocol decision for transport and gateway errors; Core 1739 explicitly permits a 503 for unavailable ordered state. A version-bound typed operation refusal can be judged only if that operation's evidence and rule make it attributable.                                                                                                          |

Use `decodeWireDecision` to keep the response classes explicit. Source and
detail should be authored or typed, not unrestricted server strings. The
recorder binds the **first observed decoded failure** to exactly one assertion
and returns it if a later missing input prevents completion. Do not reuse the
single-assertion recorder for multi-duty cases; those cases must name each
affected duty. Unwrapped `ObservedConformanceFailure` remains a failure
across prerequisite and applicability checks, while a typed stop
(`stop.incomplete`) keeps the missing observation and wire evidence.

A reader of an old report finds the old words (`not-verified`, `advisory`, `out-of-scope`, `UNVERIFIED`) only in
`src/report/legacy-import.ts`, which reads them as input and writes the typed vocabulary.

This contract is not proof that every case uses the decoder. Each case's own tests show how it decodes.

An explicit `declaration.json / notOffered` entry can settle a classified product surface by static review: an
unconditional Core duty for a claimed role fails, a Core-conditional duty is not applicable if its support condition
is false, and a dependent case names the failed record using `blocked-by`. This is not a wire observation. A missing
binding alone, an ambiguous mapping or an unavailable test affordance does not fail the product. The public reason
identifies the declared action and Core line without repeating arbitrary kit prose.
