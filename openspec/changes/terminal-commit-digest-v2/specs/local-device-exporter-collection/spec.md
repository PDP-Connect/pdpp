## ADDED Requirements
### Requirement: Versioned terminal commit canonicalization
Terminal commit envelopes SHALL name their canonicalization version. Version 1 SHALL retain existing locale ordering. Version 2 SHALL sort terminal fact stream names by UTF-16 code units. Unknown versions SHALL be refused.

#### Scenario: Language-independent new commit
- **WHEN** a version 2 envelope is hashed on hosts with different language settings
- **THEN** its canonical bytes SHALL be identical

#### Scenario: Existing commit retry
- **WHEN** a persisted version 1 commit is retried after an upgrade
- **THEN** its version and canonicalization rule SHALL remain version 1
