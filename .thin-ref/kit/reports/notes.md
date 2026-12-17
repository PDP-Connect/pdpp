# Reading the Vana report

Report: `assessment.json` and `assessment.md` (per record), `report.json` and `report.md` (per case), from one run of
`conformance/run.sh` on 2026-12-09 at the pins in `provenance.json`: the Vana Personal Server (`scripts/vana-target.sh`,
personal-server-ts `fe4271e1a44edadb50b884a32acab82abb21f056`, v1.53.1) as authorization server and resource server, with
Vana Account (`scripts/vana-account.sh`, unity-surfaces `main` at `0e717e0465`) as the owner's consent surface in front of it,
assessed with suite `d8681679ed4256398b2bf2665d38b09a034efb35` (PDP-Connect/pdpp, result model, report v3).
`assessment.json`, `report.json` and `report.md` come from the run's public evidence pack; the private exchanges stay with the operator.

PDPP has no reference implementation. A Fail is a result about this product at this commit, not about PDPP.

Counts, selected records (1175): pass 223; warning 1; fail 2; inconclusive 48; not run 835; error 66. Not applicable 383
(capability 32, role 351). Uncovered 71. Exit code 1.

What to do about each is in `../WORKLIST.md`, grouped by who acts: the product, this adapter, or the suite.
The two Fails are 5.R879-1 (Account's consent page omits the declared meaning of the time field) and 8.0-1 (owner sparse
projection drops schema-required fields, 8.L2223e; an unknown field on an owner-current read answers 200, 8.L2416a).
The Warning is 8.L2052a (no `resource_name` in resource metadata).
