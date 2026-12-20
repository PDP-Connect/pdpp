# D21. A consent decision must be the owner's act

**Leader.** The OpenID suite drives the consent page with the plan's browser tasks and judges the authorization
response that results. It does not check when the response was sent relative to the click, or which control was
clicked.

**What we do.** For each decision task the last command is the decision click; no authorization response and no Core
grant may exist before it; the clicked element is an enabled, visible control; the grant's streams equal the streams
checked on the page at the click; and `approve` and `deny` click different controls. For `narrow` and the other
choices, the task's own commands must change the control that carries the decision (contract section 3.1, R10).

**Why.** Consent is the duty PDPP exists for. A page that grants on load, or on any click, would pass an
outcome-only check while the owner decided nothing. This is stricter than the leader, which is why it has a page.
