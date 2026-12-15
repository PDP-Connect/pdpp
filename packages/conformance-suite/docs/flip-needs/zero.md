# Package zero: parts assembly (built) and the stored-state fault verb (decision needed)

## Built

- `src/run/flip-zero-assemble.ts`: the merge the kit's `v3/assemble.mjs` did, with the same rules and the same error text
  (`parts/a.json and parts/b.json set .x differently (1 and 2)`). A product folder holding `parameters.base.json` (and
  `parts/*.json`, in name order) needs no generator. Output is byte-identical to the kit's committed `parameters.json`.
- `src/run/main.ts`, blocks `// flip:zero`: `run --product DIR` assembles into a folder the run makes (`Root`, removed after
  the run) when `DIR/parameters.base.json` exists, and reads that file as its parameters; a `--parameters FILE` is read as
  given. New command `pdpp-conformance assemble DIR [--out FILE]` prints or writes the same document, for a tool that still
  needs the file. `main.ts` is not on the list of files this package may not edit; the trunk may move the block.
- Digests: the run's `parameters` digest is of the assembled text, so a run of `parameters.json` and a run of base plus
  parts of the same content compare as the same parameters.

## Stored-state fault verb: stopped, a contract decision is needed

Decided: not built (contract section 12, "stored-state damage"). The stored-row cases are `not-run` with "no stored-state
fault offered" in a generic run; the product's own hook stays in its kit.

Not built. Section 6.4 of `docs/adapter-contract.md` closes the launcher verbs (`prepare`, `up`, `down`, `release`, `clock`,
`collect`) and section 4.1 closes the `storeFault` values; the open-points list says no verb or case action edits a stopped
instance's stored rows. What the kit's hook does (`state-fault.mjs`: rewrite a stored grant with or without its seal, change
the store's version row, damage the record store's pages, copy and restore the authorization database) is shaped by this
product's files, and Core says nothing about stored state, so the suite cannot name those faults from Core. The decision:
does the contract require a product to offer stored-state damage at all, and if so as which product-independent faults
(for example "a stored grant of an older writer", "a stored grant changed without its seal", "an unknown store version", "the
record store unreadable", "the history store lost", each with the answer the suite expects), through which new verb
(`fault <name>` on a stopped instance, run by a case action that stops, calls it and starts again) and with which new
`storeFault` values for rows 27 and 28 and which listener kind for the held request across a crash (life.md needs 1, 2, 3, 5)?
If the answer is no, the stored-row cases stay `not-run` in a generic run and `v3/hooks/life/state-fault.mjs` stays in the
kit as a product-only hook. `legacy-authorization`, `internal-fault` and `historyLoss` through `up --config` need none of
this and work today.
