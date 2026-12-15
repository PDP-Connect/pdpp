# Neutral names: what a kit must rename

The suite names no product. One product word for the component that receives a client's authorization request and
hosts the consent pages is replaced by **authorization broker**, the suite's existing term
(`ClientUnderTest.authorizationBroker`). Core names only the surface ("consent UI", "final owner review surface"), not
the service, so the term is the suite's. There is no compatibility alias: a kit that uses an old name must change it in
the same re-pin to the suite head that carries this change.

| Old name | New name | Where a kit or a report reader meets it |
| --- | --- | --- |
| `AccountModel` (type) | `BrokerModel` | exported from the package (`src/index.ts`); a client module's `authorizationBroker.model` |
| `"current-account"` | `"broker-metadata-only"` | `BrokerModel` value; `assessment-3.schema.json` enum; report JSON |
| `"account-data-access-check"` | `"broker-data-access-check"` | as above |
| `ACCOUNT_MODEL_LABELS` | `BROKER_MODEL_LABELS` | report text for each model |
| `accountModel` (field) | `brokerModel` | case results, record results and assessment JSON |
| `INPUT.deployedAccount`, reason `input:deployed-account` | `INPUT.deployedBroker`, `input:deployed-broker` | the not-run reason of a record run only on the suite's model |
| `separateAccountService` | `separateAuthorizationBroker` | `adapter-declaration-2.schema.json`; `init` answers and `pics.yaml` |
| worksheet blank `accountService` | `authorizationBroker` | `pixit.yaml` written by `init` |
| the product word in the qualifiers "(… model)" and "conditional on … change" | "broker model", "conditional on broker change" | assessment text |
