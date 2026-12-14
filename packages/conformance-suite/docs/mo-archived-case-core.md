# Archived Core verdict review (locked 8a8dbead)

These companion checks read normalized observations from existing records. They
make no requests and contain no target arrangement or acquisition code. Supply
observations only after an independent reviewer matched the case, target build,
input, control, and complete capture. An input's binding flag says that review
happened; it cannot establish authenticity on its own. Do not supply original
credentials or unnecessary owner records.

| Case | What an independently reviewed sample can decide |
| --- | --- |
| 8.12-34 | Exact and range separately; the keys match an independently expected strict subset. Missing support requires authoritative absence plus the corresponding rejection. |
| 8.12-35 | The linked parent and limited child list match independently expected identities. A missing control or incomplete list is not a pass. |
| P3-5 | The old copies are observably gone. A complete, empty reacquisition log is valid and is different from a missing log. |
| S12-predicate-based-grant-scoping-1 | An actual owner narrowing did not narrow the independent client output or grant. An unsupported owner operation cannot prove supported-path isolation. |
| 5.R879-2 | The render conveyed the exact inclusive time bound and declared meaning; it need not match English wording. |
| 6.R1091-3 | Optional default description and omission are both permitted. The separately supplied description is rendered. |
| 6.R1202-4 | Both malformed bounds have the binding error; describing it is optional. Public and private failure paths are not conflated. |
| 6.R1218-1 | An archived public binding failure preserves its error and did not redirect to the invalid destination. Login timing alone is not a violation. |
| Core 1226 optional branch | The required control does not issue; omission of the optional stream or refusal is valid. |
| 6.R1250-2 | The field floor holds. A fixed resolution does not prove optional narrowing controls. |
| 7-1650-0 | Verified absence can mark the behavior not applicable at this pin. Discovery cannot pass the overlap rule. |

The package test glob already includes the companion file. It does not enter
the product case denominator. The family registry is explicit
(src/tests/family-registry.ts:51,118); it has no loader for arbitrary new
judgement modules. Binding these inputs to product assessment would first
require a reviewed adapter/archive input contract plus appropriate case and
clause registrations. A one-line registry entry would be misleading.

From the repository root, the owner can run:

`pnpm --filter @pdpp/conformance-suite typecheck`

`cd packages/conformance-suite && node --test --import tsx test/mo-archived-case-core.test.ts`

Neither command was run for this patch.
