# Processing lifecycle conformance fixture v1

This synthetic profile is for isolated suite calibration. It has no public
registration and authorizes no use of owner data. The fixture operation
compares an inert synthetic record identifier with itself. The operation
retains no result.

The issuer returns an Ed25519-signed credential with the permission, client,
processing grant, acquisition grant, record, issuance time and expiry.
The verifier checks these bindings and the half-open validity interval.
The profile limits cessation to 60 seconds and never permits processing
past a grant's expiry or a known future erasure effective time.
