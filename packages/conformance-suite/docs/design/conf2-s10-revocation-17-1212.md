# S10-revocation-17: Bind disposition recording to revocation order

**DRAFT. No implementation observation, signature or verdict.**

Pinned suite `648a6d48d7ab0d50b7a1d1a11211f5e982498daf`. Authorization server, Core 2783; `src/requirements/records/sec9to13.ts:5582–5590`, residue inventory line 18. If a refresh-family revocation carries a disposition, the AS records that disposition before, or atomically with, the revocation.

Keep already approved positive evidence for the conveyed disposition and separately observable revocation under the same redacted subject, credential/event binding and exact deployed revision. Retain distinct immutable receipts and the limits of each observation. Subject-bound passive implementation provenance may establish the internal ordering or shared commit; label uncertain clocks or incomplete spans. If a qualified signed internal account is eventually required, it addresses only that invisible residue, not a missing disposition observation or revocation result.

Missing: approved matching positive evidence and release-bound read-only ordering provenance with sufficient subject/event linkage. No live operation, token collection, signing or result change.
