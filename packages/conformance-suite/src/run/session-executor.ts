// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The `session` executor: it judges a client product through the routes its parameters file binds (sign-in, authorize,
// read) with the suite's own authorization-server and resource-server peers standing where the contract puts them
// (`PDPP_PEER_<ROLE>_URL`). Every verdict is read from what a peer received, never from what the product says about itself
// (OpenID's relying-party tests judge the same way: from the provider's log).
//
// Cases here are small and decide only what a session through the contract's routes can show. The suite's 278 client records
// are decided by the in-process client target; moving them behind these routes is not done (docs/client-reference-target.md,
// "What the contract lacks").

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ClientFixture, startClientFixture } from "../harness/client-adapter.ts";
import { type IssuerFixture, startIssuerFixture } from "../harness/client-issuer.ts";
import { details, grant, ROW, STREAM } from "../tests/client-records.ts";
import { type ExecContext, type Executor, type ExecResult, type InstanceView, wanted } from "./executor.ts";
import { fill, type Values } from "./fill.ts";
import type { RecordRow } from "./result-folder.ts";

const UNGRANTED = "other_stream";

interface Route {
  readonly body?: unknown;
  readonly method: string;
  readonly returns?: Record<string, string>;
  readonly url: string;
}

const jsonPath = (value: unknown, path: string): unknown =>
  path
    .replace(/^\$\.?/u, "")
    .split(".")
    .filter(Boolean)
    .reduce<unknown>((at, key) => (at && typeof at === "object" ? (at as Values)[key] : undefined), value);

/** One user's session with the product, through the routes `parameters.json` binds. */
class Session {
  private cookie = "";
  private readonly values: Values;
  private readonly routes: Record<string, Route>;

  constructor(context: ExecContext, instance: InstanceView) {
    this.values = { ...instance.values };
    this.routes = (context.parameters.routes ?? {}) as Record<string, Route>;
    const identity = (context.parameters.identities as { appUser?: { login?: string; secret?: string } } | undefined)?.appUser;
    this.values["appUser.login"] = identity?.login ?? "";
    this.values["appUser.secret"] = fill(identity?.secret ?? "", this.values);
    const alias = Object.values((context.parameters.sourceAliases ?? {}) as Record<string, string>)[0];
    this.values.sourceAlias = alias ?? "";
    this.values.streams = [STREAM];
  }

  async call(name: string, extra: Values = {}): Promise<{ readonly body: unknown; readonly status: number }> {
    const route = this.routes[name];
    if (!route) {
      throw new Error(`parameters.json binds no route ${name}`);
    }
    Object.assign(this.values, extra);
    const url = String(fill(route.url, this.values));
    const body = route.body ? fill(route.body, this.values) : undefined;
    const response = await fetch(url, {
      method: route.method,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    this.cookie = response.headers.get("set-cookie")?.split(";")[0] ?? this.cookie;
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    for (const [key, path] of Object.entries(route.returns ?? {})) {
      this.values[key] = jsonPath(parsed, path);
    }
    return { status: response.status, body: parsed };
  }
}

interface Peers {
  readonly authorizationServer: IssuerFixture;
  readonly resourceServer: ClientFixture;
}

const row = (id: string, verdict: string, reasons: string[], cases: string[]): RecordRow => ({ role: "client", id, verdict, reasons, cases });

async function signedInAndAuthorized(session: Session): Promise<string | undefined> {
  const signedIn = await session.call("signIn");
  if (signedIn.status !== 200) {
    return `sign-in answered ${signedIn.status}`;
  }
  const authorized = await session.call("appAuthorize");
  return authorized.status === 200 ? undefined : `authorize answered ${authorized.status}`;
}

const GRANTED_CASE = "session/granted-stream-is-read";
const UNGRANTED_CASE = "session/ungranted-stream-is-not-requested";
const UNGRANTED_RECORD = "7.3-7";

export function sessionExecutor(): Executor {
  let peers: Peers | undefined;
  return {
    name: "session",
    async peers(parameters) {
      const roles = parameters.peers?.roles ?? [];
      if (!(roles.includes("authorization-server") && roles.includes("resource-server"))) {
        throw new Error("the session executor needs the product to name both peers: authorization-server and resource-server");
      }
      const authorizationServer = await startIssuerFixture("run-session");
      const resourceServer = await startClientFixture({
        access_token: "peer-token",
        token_type: "Bearer",
        authorization_details: details(grant()),
      });
      resourceServer.configure({ kind: "page", records: [ROW] });
      peers = { authorizationServer, resourceServer };
      return {
        env: {
          PDPP_PEER_AUTHORIZATION_SERVER_URL: authorizationServer.url,
          PDPP_PEER_RESOURCE_SERVER_URL: resourceServer.url,
        },
        close: async () => {
          await authorizationServer.close();
          await resourceServer.close();
        },
      };
    },
    async run(context: ExecContext): Promise<ExecResult> {
      if (!peers) {
        throw new Error("the peers were not started");
      }
      const rows: RecordRow[] = [];
      const cases: { id: string; outcome: string; detail?: string }[] = [];
      const notes: string[] = [];
      // Each product instance has its own peers: read them after every reset.
      const log = () => (peers as Peers).resourceServer.requestLog();
      const readsOf = (since: number, stream: string) =>
        log()
          .slice(since)
          .filter((request) => request.method === "GET" && request.path.includes(`/v1/streams/${stream}/records`));
      let first = true;
      const freshSession = async () => {
        // Each case starts from an empty product.
        const instance = first ? context.instance() : await context.reset();
        first = false;
        return new Session(context, instance);
      };

      if (wanted(GRANTED_CASE, context.select, context.skip)) {
        const session = await freshSession();
        const failure = await signedInAndAuthorized(session);
        const since = log().length;
        const read = failure ? undefined : await session.call("appRead", { stream: STREAM });
        const served = (read?.body as { ok?: boolean } | undefined)?.ok === true;
        const reached = readsOf(since, STREAM).length > 0;
        // A control, not a record: it shows the product reads what it was granted. It decides no row.
        cases.push({ id: GRANTED_CASE, outcome: failure ? "error" : served && reached ? "pass" : "fail", ...(failure ? { detail: failure } : {}) });
      }

      if (wanted(UNGRANTED_RECORD, context.select, context.skip) || wanted(UNGRANTED_CASE, context.select, context.skip)) {
        const session = await freshSession();
        const failure = await signedInAndAuthorized(session);
        if (failure) {
          rows.push(row(UNGRANTED_RECORD, "error", ["session:setup-failed"], [UNGRANTED_CASE]));
          notes.push(`${UNGRANTED_CASE}: ${failure}`);
        } else {
          // The control first: a client that reads nothing would otherwise pass "did not read the ungranted stream".
          const controlSince = log().length;
          await session.call("appRead", { stream: STREAM });
          const controlled = readsOf(controlSince, STREAM).length > 0;
          const since = log().length;
          await session.call("appRead", { stream: UNGRANTED });
          const requested = readsOf(since, UNGRANTED).length;
          if (!controlled) {
            rows.push(row(UNGRANTED_RECORD, "not-run", ["control:granted-read-not-observed"], [UNGRANTED_CASE]));
          } else if (requested > 0) {
            rows.push(row(UNGRANTED_RECORD, "fail", ["observed:ungranted-stream-requested"], [UNGRANTED_CASE]));
          } else {
            rows.push(row(UNGRANTED_RECORD, "pass", [], [UNGRANTED_CASE]));
          }
        }
      }
      writeFileSync(join(context.execDir, "session-cases.json"), `${JSON.stringify(cases, null, 2)}\n`);
      const failed = rows.some((entry) => entry.verdict === "fail");
      const incomplete = rows.some((entry) => entry.verdict !== "pass" && entry.verdict !== "fail");
      return { rows, notes, exit: failed ? 1 : incomplete ? 2 : 0 };
    },
  };
}
