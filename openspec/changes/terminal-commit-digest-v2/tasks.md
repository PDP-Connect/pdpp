## 1. Implementation
- [x] Confirm version is carried on the wire.
- [x] Add v1 golden and v2 locale regression tests.
- [x] Add version 2 canonicalization while preserving version 1.

## 2. Acceptance checks
- [x] Run reference-contract tests and typecheck (173 tests pass). Lint was attempted but the installed Biome 2.5.15 cannot read the current config (package pins 2.6.9).
- [x] Validate this change with OpenSpec (strict passes). Global validation has pre-existing failures.

Downstream server dispatch, collector capability admission, durable retries and vendor pins are implemented in dependent repository PRs.
