# D10. Declaration answers are cited and checked

**Leader.** ISO/IEC 9646 PICS: the supplier answers each item derived from the standard, and the answers select the
test cases. The answer is the supplier's statement.

**What we do.** Every capability item of a claimed role must be answered, and each answer and limit cites a source
(an `https://` page, a repository line at the product pin, or a discovery pointer). A `true` answer only adds records.
A `false` answer narrows selection only when the suite checks it: by a discovery member, by a probe case that runs
whatever the answer, or by a required binding (contract section 7.1). A probe that contradicts the answer selects the
item's records as for `true` and leaves the claim `incomplete`. Until a probe exists, `false` leaves the item's records
`not-run`.

**Why.** Here the supplier also runs the test. A PICS answer that removes tests on its own word lets a product skip the
records it would fail. The citation shows where the product says it; the check is what makes the answer safe to select
on.
