# D13. Published documents pinned by digest, with an origin

**Leader.** ISO/IEC 9646 asks a supplier for a declaration (PICS) and run parameters (PIXIT), not for a register of
published documents.

**What we do.** Products in the seven roles outside Core section 9 (source declarations, profiles, registries,
reports, specifications) list the documents they publish in `subjects`, each pinned by digest, bound to this product
by `about`, and marked `published` (fetched from its address) or `served` (fetched from a throwaway instance the suite
started). A served document shows only that the running pinned product produced it, not that its content is true
(contract section 8.2).

**Why.** These roles have no running service to observe; their duties are about what they publish. A digest pin makes
the document under assessment exact, and the origin says how much the suite saw for itself.

**What this does not cover.** The pins and `about` are the publisher's word unless an anchor ties them to a public tag
or registry digest. A `published` document proves only that the address served those bytes. The result prints C2
when no anchor exists.
