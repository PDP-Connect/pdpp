# Package res: what the trunk applies

Written for the trunk builder. The files named here are the trunk's (intake-3.ts, kit-config.ts, route-rules.ts). Without items 1 to 3 the
kit part `conformance/v3/parts/res.json` is refused at intake with the 50 refusals listed in item 1; with them it passes the schema and
`reviewContract3` (checked at `e543066166` plus this branch, merged with `conformance/v3/parameters.json`).

## 1. intake-3.ts case values and places (`CASE_VALUES`, `allowedAt`, `LOOPS`)

| Name | Allowed in | Why |
|---|---|---|
| `{sourceMethod}` | URL and body of every route that allows `{sourceAlias}` | The product keeps each source behind a configured method, named by the last path segment of its source address. `callRoute` now supplies it from `sourceAlias` (route-template.ts, `withSourceMethod`); one alias cannot give both the address and the method. |
| `{version}` | body of `declarationSubmit`, `declarationWithdraw` | The product refuses a declaration with no `declaration_version`. The suite now sends a version of its own on every submission (resources-from-routes.ts `fresh`; the seed's is `1`), because the product keeps the current revision when it is sent a version it already holds. `{declaration.source.version}` is the same value. |
| `{declaration.source.name}`, `{stream.name}`, `{stream.properties}`, `{stream.required}`, `{stream.primaryKey}`, `{stream.cursorField?}`, `{stream.consentTimeField?}` and a loop over `streams` | body of `declarationWithdraw` and `viewChange`, as for `declarationSubmit` | The product has no separate withdraw or view route: both are `POST /pdpp/declarations` with the whole declaration as it should read afterwards. The suite now sends `streams` and `declaration` as that result (the withdrawn stream left out, the view's fields replaced) and leaves `stream` out when the route loops over `streams` (the loop's own name). |
| `{stream.selection?}`, `{stream.query?}`, `{stream.relationships?}`, `{stream.views?}` | body of the three declaration routes | The seed's stream descriptors already carry `query`, `relationships` and `views`; cast-seed.ts now adds `selection` (fields; single records on the primary stream). The neutral list stops at six members, so the declared capabilities never reached the product. |

## 2. kit-config.ts and route-rules.ts

- `viewChange` actors: `["owner", "operator"]` (schema widened in this branch). The product's declaration route takes the operator credential.
- `KitParameters.seed`: add `foreign?: { stream: string; id: string; data: Record<string, unknown> }` (schema property `seed.foreign`, this branch). `flip-res-foreign-source.ts` reads it through a local cast until then.
- Intake: `bodyBytes` only on `blobUpload`; a route with `bodyBytes` holds no `body` (callRoute refuses both at run time).
- Intake: `sourceAliases` has one more key the suite uses, `https://fixture.invalid/owner-alternate-source` (`FOREIGN_SOURCE`, flip-res-foreign-source.ts), with no other suite source mapped to the same product source.

## 3. Facts about the base `parameters.json` that the part overrides (the v3 builder should know)

- `addresses.authorizationServer` is `{listener.HTTP}/pdpp/v1`, so `{as}/pdpp/v1/...` repeats the prefix. The part writes `{as}/owner/token`
  and uses `{rs}/pdpp/...` for the routes that live at the server root. `ownerGrants` (`{as}/pdpp/v1/grants`) and `grantEnd`/`grantErase`
  (`{as}/pdpp/v1/owner/grants/...`) in the base have the same fault; not mine to change.
- The base `ingest`/`ingestDelete` use `{instance}`; `record-writes.ts` supplies only `{instanceId}` on a write, so the part uses `{instanceId}`.
  The delete envelope needs `data.id` (the product refuses one without it) and `record.emittedAt` (record-writes.ts now supplies it).
- The base `declarationSubmit` body `{declaration}` is the suite's neutral form, which the product does not accept.

## 4. Depends on the trunk's source-scoped owner credential (T-srctok)

`ingest`, `ingestDelete`, `instanceRegister`, `instanceDisconnect`, `blobUpload` all send `as: owner`. The product refuses a record write with
its boot owner credential for another source's connection. When T-srctok mints the owner credential per source, these work unchanged. The
other-source credential does not wait for it: flip-res-foreign-source.ts mints its own and writes with it.

## 5. Not built here

- RS-20d and 8.14-3 (owner removal): the receipt's `store` stage is a read of the product's own record store from outside the product, opened
  read-only. No route gives it. It stays product code (kit `conformance/v3/hooks/res/`, see the kit report); `instanceDisconnect` is used
  for the connection ending (`disconnectOwnerInstance`), which the cases read back through Core themselves.
