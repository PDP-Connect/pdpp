# Needs from the trunk: passive

The passive records (`passiveOperatorEvidence`) are now made by the suite: `src/harness/families/flip-passive-capture.ts`,
wired by one `// flip:passive` block in `src/harness/kit-target-members.ts`.

1. `kit-config.ts`: `KitParameters` has no typed `passive` member. The capture reads `parameters.passive.instanceIdPrefix`
   through a `Json` view. Add `readonly passive?: { readonly instanceIdPrefix?: string }` and drop the view.
2. `http-target.ts`: `kitTargetMembers` is not given the discovered query base. The capture reads the protected-resource
   metadata (`pdpp_core_query_base`, default `/v1`) itself. Pass `queryBase: () => this.queryBase` in the parts to save one request.
3. `record-operator-fixture`: the capture opens its own disposable instances (`instanceRegister`, `ownerTokenMint`, `ingest`
   on the seed's empty `legacy_instants` stream). It does not supply the adapter member `recordOperatorFixture`.
   If the res package supplies it, `openDisposable` can be replaced by that member.
4. Every section needs the seed (`legacy()` present) and, for the owner DELETE and the withheld sessions, all three routes
   declared. A kit without them leaves the sections out and the cases Not run, with the reason on stderr.
