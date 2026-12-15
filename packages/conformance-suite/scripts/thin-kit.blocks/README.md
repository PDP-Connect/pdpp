# Kit move blocks

One JSON file per block, `<block>.json`, read by [`../thin-kit.mjs`](../thin-kit.mjs). A builder adds a block by adding
a file here; no shared file changes. The plan the blocks carry out is [ADAPTER-MIGRATION.md](../../ADAPTER-MIGRATION.md).

```sh
node scripts/thin-kit.mjs --kit <kit repository> --block B7-slice[,<next>...] [--kit-head <ref>] \
  --suite <pdpp checkout> --suite-commit <sha>
node scripts/thin-kit.mjs --describe <kit file> <symbol>...   # in the kit directory: print a unit entry
```

## Rules

1. **A block is a set of symbols plus their closure.** For each kit file, the fragment names the symbols that move.
   The script adds every top-level declaration those symbols reach (non-exported helpers, constants, types), found
   syntactically with `@babel/parser` (the repository's TypeScript 7 exposes no standalone parser). A declaration
   that stays in the kit but uses one the block moves stops the block: name it in the block, or leave both.
2. **Pinned by declaration, not by line.** Each closure entry is the SHA-256 of that declaration's text. On another kit
   head the script recomputes the closure; a changed, added or dropped declaration is printed with its current text
   and the block stops unless the person running it passes `--accept-drift <block>`. Drift outside the block's
   closure does not stop it. Moved test files are pinned by blob hash.
3. **Whole or partial.** A file whose closure is everything but its imports is deleted. Otherwise the closure's
   declarations are cut out and imports nothing uses any more are dropped; the rest stays.
4. **Configuration is a literal or nothing.** A constant listed under `config` must have a literal initializer
   (string, number, boolean, null, array, plain object, `as const`). Anything else stops the block and prints the
   expression; the script never evaluates code or guesses a value. Write the value by hand and list that as an edit.
   A key that already holds the same value is left alone; a different value stops the block.
5. **Routes.** A hard-coded product route listed under `literals` with `becomes.route` is written to
   `routes.<name>` of the configuration file. After the move the script greps the kit code for the literal; a hit in a
   file not listed in `pendingIn` (with the block that will remove it) stops the block.
6. **Imports.** Every remaining kit import of a moved symbol is rewritten: a suite symbol is imported from the
   suite's package root under the kit's local name (`import { suiteName as kitName }`); a configuration value becomes a
   JSON import of the configuration file. A moved symbol with no mapping, a default or namespace import of a moved
   file, a re-export or a dynamic import naming a changed module stops the block. The scan covers the kit directory
   and resolves relative, extensionless, JavaScript-spelled and configured alias imports. A computed import stops
   the move unless its file digest and exact argument are recorded under `computedImports` after checking its possible
   destinations.
7. **Edits are exact text.** A call site that must change is an edit: `find` must occur exactly `count` times (default
   1). Any other count stops the block.
8. **Checks before the commit.** The kit typecheck, the moved tests in the suite, and the kit tests of the files the
   move touched, as the fragment lists them. A failing check leaves the moved tree uncommitted for inspection.
9. **One commit per block.** The signed-off move commit records the block id, fragment digest and suite pin.
   A repeat verifies the receipt against the current head and checks the corresponding files against the move commit.
   A failed check, a failed commit or `--no-commit` records no new receipt. For a pinned block, pass the full object ID
   of the clean suite checkout at `--suite`.
10. **Head as input.** `--kit-head <ref>` starts from that kit commit (a clean checkout is detached there). Without it,
    the checkout's current head is used.

## Fragment schema

| Field         | Type                                                                                       | Meaning                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `computedImports` | Map from kit path to a SHA-256 digest and an array of argument expressions | Computed import arguments whose possible destinations were checked against the move. |
| `block`       | string                                                                                     | The block id; equals the file name without `.json`.                                                                                             |
| `description` | string                                                                                     | What moves, in one line.                                                                                                                        |
| `writtenAt`   | string                                                                                     | The kit commit the fragment's hashes were taken at. Informational.                                                                              |
| `kitDir`      | string                                                                                     | The kit directory inside the kit repository (`conformance`). Every path below is relative to it.                                                |
| `configFile`  | string                                                                                     | The kit's configuration file that `config` and `literals` write to.                                                                             |
| `stateFile`   | string                                                                                     | A legacy applied-blocks record to verify (default `thin-kit.state.json`).                                                                                      |
| `suitePin`    | `{ file, variable }`                                                                       | Where the kit names its suite commit; set to `--suite-commit`.                                                                                  |
| `units[]`     | `{ file, symbols[], closure{ name: sha256 }, whole }`                                      | What moves per file. Produce with `--describe`.                                                                                                 |
| `tests[]`     | `{ path, blob }`                                                                           | Kit test files deleted with the block (their content moved to the suite by the suite commit).                                                   |
| `config[]`    | `{ file, symbol, key }`                                                                    | A literal constant and the dotted key of `configFile` it becomes.                                                                               |
| `literals[]`  | `{ literal, becomes: { route, template } \| { metadata }, why, pendingIn{ file: block } }` | A hard-coded product route and what replaces it.                                                                                                |
| `imports[]`   | `{ from, symbol, to: { module, symbol } \| { config } }`                                   | Where a moved symbol is imported from after the move.                                                                                           |
| `edits[]`     | `{ file, find, replace, count?, why }`                                                     | An exact-text change at a call site.                                                                                                            |
| `checks`      | `{ typecheck?, suiteTests?, kitTests? }`                                                   | Commands (arrays). `{suite}` is replaced by `--suite`. `typecheck` and `kitTests` run in `kitDir`; `suiteTests` in the suite package.           |
| `commit`      | `{ subject, body[] }`                                                                      | The kit commit message. The script appends the block, the fragment hash and the suite commit, and the `Assisted-by: AI` trailer, and signs off. |
