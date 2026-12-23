// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The kit stand-in (kit-stand-in.ts) as a process of its own, on the port the run allocated, so the run command can start
// it through a version 3 launcher. Prints `listening` once it answers; SIGTERM closes it.
import { standIn } from "./kit-stand-in.ts";

const product = await standIn({ port: Number(process.env.PORT) });
// The run gives the target no query base; the product names it, as a real one does.
product.flags.resourceMetadata = true;
console.log(`listening ${product.origin}`);
process.on("SIGTERM", () => {
  void product.close().then(() => process.exit(0));
});
