# Needs of the run-tool package (for the trunk)

`run --group FILE`, `--before DIR` and `--instances K` are in `src/run/flip-runtool-*.ts` and one block in `src/run/main.ts`.
The trunk applies these in files the package does not edit:

1. `lifecycle.ts`, the `unmatched` check (about line 878): a `--select` or `--group` id as `--cases` takes it
   (`legacy:<caseId>`, `family:<caseId>`) never equals a row's `cases` entry, which has no prefix, so a group run lists every
   id as unmatched and exits 2. Compare `id.replace(/^(legacy|family):/, "")` too.
2. A product shared between instances (`--instances K`): each instance is a whole `run` with its own `PDPP_STATE_DIR` and
   suite-allocated ports (`PDPP_LISTEN_<NAME>`). A launcher must name every shared resource (a database container, a build
   cache, a port it picks itself) from `PDPP_STATE_DIR` or the allocated ports, never from a fixed name. No new variable is
   added: `--pass-env` refuses `PDPP_` names, and `PDPP_INSTANCE` stays 1 (the first instance) or 2 (a case's second instance).
3. The suite entry: `src/cli.ts` does not dispatch `run` and `compare`; they start from `node --import tsx src/run/main.ts run ...`.
   If the trunk adds the dispatch, the kit script changes in one line.
