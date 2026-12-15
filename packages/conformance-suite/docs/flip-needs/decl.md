# Package decl: what the trunk wires (declarations, probes, signed items, pins, anchors)

Built in new files only. The wiring below is in files this package may not edit.

## Done in this branch

- `run/flip-decl-probes.ts`, `run/flip-decl-procedures.ts`: the probes for `multi-instance`, `views`,
  `processing-permissions`, `provider-actions`, `live-passthrough`, `multi-grant-credentials` and `expansions`.
  They join `PROBES` in `run/absence-3.ts`, so `PROBES_WRITTEN` (what `run/intake.ts:153` hands intake) names them
  and intake no longer says "probe is not written" for them. `targets/http-target.ts` `probeAbsence()` builds the
  procedures (block marked `flip:decl`). Two check kinds are added to `harness/absence-probes.ts`
  (`member-equals`, `member-absent-or-empty-array`).
- Writes to the product: `multi-instance` writes one record of the cast's second instance through the kit's `ingest`
  route (and `instanceRegister` when the kit has one) and removes it with `ingestDelete` when the kit has one.
  `multi-grant-credentials` asks for two more grants. Both run in `setup()`, before any case.
- A probe whose arrangement is missing is `unsent`: the item's records stay not-run. `views` and the selection half
  of `processing-permissions` need the target's `submitSelection`, which needs the kit's `authorizeRequest` route
  (flow `api-approval`); a kit on the page flow has none. `processing-permissions` then rests on the AS metadata
  alone (Core 1144) and says "not sent" for the selection.

## Wiring the trunk owes

1. **Anchors** (`run/flip-decl-anchors.ts`). Before `intake()`, `await resolveAnchors(parameters)` and pass the result
   as `IntakeInput.resolveAnchor` (`undefined` for a kit with no anchor: C2 stays). Only when the run may reach the
   network.
2. **Pinned checkout.** After the suite fetches the product at `subject.pins.product`, call
   `pinnedCheckoutProblem(productRoot, pins.product)`. A problem is a declaration failure (the cited lines were read
   from another commit).
3. **Signed items** (`run/flip-decl-statements.ts`). Read the item files under the kit's `statements.dir`
   (`*.json`, one signed item each, `kind: "declaration"`), then
   `checkStatementItems({ items, subject, trustRoot, now, observedCaseIds, testRecords: loadTestRecords() })`.
   `closed` (test id to feature) feeds the report's declared closure; `statementList(check)` is the printed list.
   `subject` is `{ party: {id}, pins: { product, components }, declarationSha256 }` read from the kit (all required;
   `components` is `{}` when the kit lists none); the digest an item carries is `subjectDigest3(subject)`: sha256 of
   canonical JSON of party, product commit, component commits and declaration digest. Pass `built` from `run.json`
   (`prepare`'s report, `built-pins.ts`): with none, or one that differs from the pins, no item is accepted. The signed fields and their order are the kit's `declarationPayload`, unchanged.
   `testsTiedTo(feature, loadTestRecords())` is the list a signer may be shown for a feature.
4. **Absence decision** into the report (already in `docs/m9-trunk-edits.md`, step 3).

## Not built

- `declaration-retrieval`: the contract probe submits a declaration pointer and reads the `declaration-host` peer's
  log. The suite has no such peer (`controls/v1.ts` names the kind only) and Core defines no pointer route. The item's
  `false` leaves its records not-run.
- Not-applicable records for items the suite checks by discovery or binding (`separated-topology`, `localized-review`,
  `token-revocation`, `extension-profiles`, `multi-resource`, `confidential-clients`, `representative-approval`,
  `owner-narrowing`): intake refuses a contradicting answer, but no step turns the answer into records with the cited
  line and the discovery value as evidence.
- Statement slots and reading slots (`declaration-slots.mjs`, `reading-slots.mjs`, `account-reading.mjs`,
  `owner-action-paths.py`) are signer workflow with product wording: they stay in the kit's `sign-statements`.
- `published-result.mjs`, `move-pin.sh`: not replaced by anything in the suite (repo check of the product team).
