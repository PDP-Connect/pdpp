# Community Specification process files

The PDPP specification text is licensed under the
[Community Specification License 1.0](../LICENSE-specs) and is developed
through the [Community Specification](https://github.com/CommunitySpecification/1.0)
process. This folder holds the standard process files for that process. The
file names and numbers follow the upstream template.

| File | What it says |
| --- | --- |
| [`02-scope.md`](02-scope.md) | What the Working Group specifies. The Scope sets the bounds of each contributor's and licensee's patent commitment. |
| [`03-notices.md`](03-notices.md) | Code of Conduct contacts, license acceptances, withdrawals, and patent exclusion notices. |
| [`04-license.md`](04-license.md) | Which license covers specification text, source code, and documentation. |
| [`05-governance.md`](05-governance.md) | The Community Specification Governance Policy 1.0: roles, consensus, appeals, and due process. |
| [`06-contributing.md`](06-contributing.md) | The Community Specification Contribution Policy 1.0: issues, pull requests, review, and merge. |

`05-governance.md` and `06-contributing.md` are copied unchanged from the
upstream template. The other files are filled in for PDPP. The license text
itself is in [`LICENSE-specs`](../LICENSE-specs), and the Code of Conduct is
[`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md).

## How these files relate to the rest of this repository

These files do not change [`GOVERNANCE.md`](../GOVERNANCE.md). Part A of
`GOVERNANCE.md` binds the maintainers (§9) and sets, for each phase, who
reviews, decides, and merges changes to the specification (§2 and §7).
`05-governance.md` §1 allows a Working
Group to adopt roles in addition to its own. Approved text is published under
the Community Specification License through this process (§7).

- **Editors:** for root protocol specifications, the active maintainers in
  [`MAINTAINERS.md`](../MAINTAINERS.md) act as editors for the current draft.
- **Participants** are those who have made Contributions under the Community
  Specification License.
- [`CONTRIBUTING.md`](../CONTRIBUTING.md) is this repository's additional
  contribution policy, which `06-contributing.md` allows a Working Group to
  adopt. It gives the spec-first workflow, test expectations, and the Developer
  Certificate of Origin sign-off that every commit carries.
