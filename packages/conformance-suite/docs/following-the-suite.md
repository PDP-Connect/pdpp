<!--
Copyright The PDP-Connect Contributors
SPDX-License-Identifier: Apache-2.0
-->

# Following the conformance suite

Each product keeps its own exact suite pin. Follow the suite with a reviewed pull request, never an automatic merge. Add this workflow to a product after reviewing the action and replacing the placeholder with its **full reviewed commit SHA**.

```yaml
name: Follow the conformance suite
on:
  schedule:
    - cron: "15 8 * * 1"
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
  actions: write
concurrency:
  group: follow-conformance-suite
  cancel-in-progress: false
jobs:
  follow:
    runs-on: ubuntu-latest
    steps:
      - uses: PDP-Connect/pdpp/.github/actions/follow-conformance-suite@REVIEWED_FULL_COMMIT_SHA
        with:
          pin-file: conformance/suite.env
          pin-keys: PDPP_SUITE_COMMIT
          also-in: conformance/v3/parameters.base.json
          dispatch: conformance.yml
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

The runner needs Node 22 or later; use the hosted runner's installed Node or a reviewed and commit-pinned setup action if needed. Adjust the pin file, keys and dispatch workflow names for your product. Only list workflows with a `workflow_dispatch` trigger, and review those workflows before enabling the schedule. Repository settings must permit Actions to create pull requests. The action writes only to the repository that calls it and only reads the suite's.

`pin-file` holds the pin as `KEY=commit` lines. `also-in` names other files that state the same commit, such as the kit's parameters; the action replaces it there in the same commit, and stops if one of them states another.

For a manual preview set `dry-run: "true"` in a reviewed workflow run. No writes or dispatches occur; the preview shows changed pin lines without unrelated file contents. The fixed branch is `conformance/follow-suite`. Add the product's new recorded result to it when the reasons are clear; from then on the action leaves the branch alone until its pull request is merged or closed. Delete the branch after a merge. The action also makes no change when the pinned commit is not an ancestor of the current suite. A maintainer reviews the linked suite commits and test results, resolves actual product gaps, and decides whether to merge. An automated PR is not evidence that the product meets the new suite. If workflow dispatch fails, investigate the named file and rerun; an existing follower PR can be retried without creating a duplicate.

## Migration: owner ending notice and review envelope names

When following a pin that introduces these parameters, add the selector to the kit's `parameters.json` wherever its page uses an `open` command. Previously no parameter was supplied; for a page with the former test ids, add:

```json
"endingNotice": "[data-testid^=\"pdpp-grants-failed-\"], [data-testid^=\"pdpp-grants-declined-\"]"
```

Use the product's own equivalent selector rather than copying these ids to unrelated pages. The parameter names the existing failed/declined ending region, not the action's outcome or expected evidence.

For an existing `approvalArtifactFormat`, change exactly the matching line:

| Old parameter line | New parameter line |
| --- | --- |
| `"approvalArtifactFormat": "consent-review-model-v1"` | `"approvalArtifactFormat": "digest-data-policy-v1"` |
| `"approvalArtifactFormat": "reference-approval-review-v1"` | `"approvalArtifactFormat": "versioned-single-review-envelope-v1"` |

The same independent envelope, request binding, digest, display and semantic checks remain. `synthetic-approval-review` is unchanged. Update the pin and the corresponding kit parameters in the same reviewed change; old names are not aliases.
