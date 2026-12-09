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
4. **Not applicable** requires evidence that the named locked Core condition
   does not apply. An adapter flag, missing route or unsupported guess is not
   independent evidence. Report the condition and evidence.

“Testing cannot guarantee conformance to a specification since it detects
errors rather than their absence.” [ISO/IEC 9646-1 / ITU-T X.290](https://www.itu.int/rec/dologin_pub.asp?lang=e&id=T-REC-X.290-199504-I!!PDF-E&type=items)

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

The runner and report are still being migrated. This contract is not proof that
every case uses the decoder or every report-layer orphaned outcome is resolved.
