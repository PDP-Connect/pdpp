# The version 3 conformance kit

This folder is what the PDPP conformance suite reads to assess the Personal Server (`run --product conformance/v3`,
see `../README.md`). A product team can copy it as a model: the files marked CHANGE describe this product and are
rewritten for another one; the files marked KEEP are suite fixtures and are copied unchanged.

| File or folder | What it is for | |
|---|---|---|
| `declaration.json` | What the product offers: roles, topology and the answer to each optional feature, with its evidence. | CHANGE |
| `parameters.base.json` | How to reach the product: pins, launcher, configurations, listeners, addresses, identities, clients, routes and timings. | CHANGE |
| `parts/auth.json` | The consent-review address and the review, decision and token-exchange routes. | CHANGE |
| `parts/decl.json` | The statements folder and the declaration-document route. | CHANGE |
| `parts/hosted.json` | Clients registered by metadata document and the hosted-client offer. | CHANGE |
| `parts/life.json` | The stored-state builds `historyLoss` and `storeFault`. | CHANGE |
| `parts/pages.json` | The consent and grants page tasks the suite's browser runs, and the owner's page session and signer key. | CHANGE |
| `parts/passive.json` | The connection-handle prefix the passive-record cases use. | CHANGE |
| `parts/res.json` | Source and connection aliases, the foreign seed record and the resource routes. | CHANGE |
| `launch` | The launcher the suite runs (`up`, `down`, `release`); writes the env file named by `launcher.envNames`. | CHANGE |
| `hooks/life/` | `state-fault.mjs`, the stored-state faults made on a stopped server, and its notes. | CHANGE |
| `hooks/pages/NEEDS.md`, `hooks/res/README.md` | What the launcher and the kit still owe the page and resource cases. | CHANGE |
| `server-declarations/` | The fixture source declarations the boot loads, matching the suite's seeded streams. | KEEP |
| `statements/` | Signed declaration items, verified against the pins in `parameters.base.json`. | CHANGE |
| `PENDING.md` | What is written here but not yet in effect, each with what closes it. | CHANGE |
| `README.md` | This page. | CHANGE |

## How the parameters are assembled

The kit has no assembly step of its own. The suite reads `parameters.base.json` and every `parts/*.json` at the start
of a run and merges them into one parameters document; the suite's `assemble v3` prints the result. Arrays in a part are
appended to the base's arrays (`hooks/pages/NEEDS.md`), so `configurations.builds` and `launcher.envNames` hold the base's
entries and the parts' entries together.

Four routes are written in both `parameters.base.json` and `parts/res.json` with different bodies: `declarationSubmit`,
`ingest`, `ingestDelete` and `ownerTokenMint`. Which copy the assembled document keeps is the suite's merge rule, which is
not written in this repository, so both copies stay until that rule is checked (`PENDING.md`, item 4); then the copy
the suite drops is the one to delete. `declarationDocumentSubmit` in `parts/decl.json` posts to the same URL as
`declarationSubmit` but is a separate route with its own name, so both are live.

## What stays outside this folder

`launch` still runs `../scripts/vana-target.sh` and `../scripts/vana-account.sh` and reads `../suite.env` for the
suite, Personal Server and Account commits. Those files are outside `v3/` and are not part of the kit a product team
copies; another change removes the scripts.
