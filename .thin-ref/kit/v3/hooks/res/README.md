# hooks/res: product code the resources family still needs

Not replaced by the suite, because no route of the product gives what they read:

- `conformance/src/vana-ps-owner-removal-observe.ts` and `vana-ps-owner-removal.ts` (plan row 36, RS-20d and 8.14-3): the
  receipt's `store` stage reads the live records of the product's own store file, opened read-only from outside the product
  (`readLiveKeys`). They also need `vana-ps-operator-log.ts` (`disposableAt`) for the throwaway server's state folder.
  The kit offers no `routes.instanceDisconnect`: Vana deletes a connection for good (registering it again answers 409
  `connection_deleted`), so the suite could not put it back for the next case. The store read stays here.

Move these files here, with their imports, in the step that deletes the old target-module tree. Nothing else of package res stays.
