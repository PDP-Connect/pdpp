# Resource extension discovery fixture profile v1

This companion profile is a conformance fixture. A deployment implementing it supports the signed evidence exchange in [Evidence profile fixture v1](evidence-profile-fixture-v1.md).

The protected resource metadata advertises this optional capability with the JSON member `urn:pdpp:conformance:evidence-discovery:v1` set to `true` inside its `capabilities` object. A client confirms support by submitting evidence using the profile's ordinary producer binding and observing independently verifiable evidence on a granted record read.

The profile does not change Core grants, disclosure, input validation, or the exact shape of tombstones and evidence items.
