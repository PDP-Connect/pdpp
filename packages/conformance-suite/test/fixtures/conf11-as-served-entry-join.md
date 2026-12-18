# Synthetic served-entry file join

This test-only format exercises the pinned readers for AS-1 and 6.12-22/-32/-5/-6. It does not authenticate an observer, demonstrate what an authorization server deployed, prove a sign-in or record a product verdict. Both inputs are already available, minimized fictional JSON file contents. Keep credentials, URLs, parameters, diagnostics, account and personal content out of them. The join never opens any file, makes a request, or invokes an adapter; the caller supplies the two file contents.

| File | Required keys | Row form |
| --- | --- | --- |
| Inventory | `schema` = `synthetic-served-entry-inventory/v1`, `release`, independent inventory `observer`, and nonempty `advertised` | `entryId`, `binding` (`interactive`, `pushed` or `noninteractive`), a fictitious `route`, and `transactionAlias`. Entry IDs and transaction aliases are unique. |
| Capture | `schema` = `synthetic-served-entry-capture/v1`, the same `release`, exact `inventorySha256`, and `observed` | The same row fields plus `events`. Each event has `kind` and strictly increasing integer `order`. A fictitious `observer` is needed to resolve the row; omitting it leaves the row open. `diagnostic` optionally records only `observed` or `not-observed`. |

Each file is limited to 16 KiB and 16 rows; at most 24 events per capture. Aliases and observers use fictitious `fixture-…` labels and route labels use `/fixture-…`. Undeclared captures, advertised entries without a capture and missing independent origins remain open. Keep the owner and client observers distinct, with an independent validation origin. A completed noninteractive fixture has no owner chronology or visibility. The returned summary keeps only entry IDs, sequence numbers and categorical visibility.

Example inventory file, one line with a single trailing LF:

```json
{"schema":"synthetic-served-entry-inventory/v1","release":"fixture-release-a","observer":"fixture-catalog","advertised":[{"entryId":"authorization","binding":"interactive","route":"/fixture-authorization","transactionAlias":"fixture-authorization-a"}]}
```

Example capture file. Update the digest if the inventory's exact file bytes differ, including whitespace:

```json
{"schema":"synthetic-served-entry-capture/v1","release":"fixture-release-a","inventorySha256":"376b751ee1e7c7b5f7b2b1acbb1c5dce9ab6ca165dca2783272c9af00eda26d5","observed":[{"entryId":"authorization","binding":"interactive","route":"/fixture-authorization","transactionAlias":"fixture-authorization-a","events":[{"kind":"public-validated","order":10,"observer":"fixture-validator"},{"kind":"client-observed","order":20,"observer":"fixture-client","diagnostic":"not-observed"},{"kind":"owner-authenticated","order":30,"observer":"fixture-owner"},{"kind":"owner-resolved","order":40,"observer":"fixture-owner"},{"kind":"owner-reviewed","order":50,"observer":"fixture-owner","diagnostic":"observed"},{"kind":"client-observed","order":60,"observer":"fixture-client","diagnostic":"not-observed"}]}]}
```

The example records fixture validation at 10, authentication at 30 and first owner resolution at 40. The owner observed a diagnostic in review at 50; the separate client did not. `productCoverage` remains `not-verified` throughout. For a future actual assessment, an operator must separately provide authorized minimized independently attributable served-entry inventory and same-release actor chronology/visibility. This example is neither that evidence nor an operator command.
