// A forwarding proxy the suite runs in front of a product's published origin, so a case can pause one request after it
// arrived and before the product sees it, act through ordinary routes, and then let it through. It forwards every request
// and answer unchanged (bodies whole) and never answers for the product. It knows no product: the caller says which
// request to pause.

import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface HeldRequest {
  readonly method: string;
  readonly path: string;
  readonly body: Buffer;
  readonly headers: IncomingHttpHeaders;
}

export interface RequestPause {
  /** True when a matching request arrived within the bound, false when none did. */
  readonly started: Promise<boolean>;
  /** Forward the paused request unchanged. Settles once it was handed to the product. */
  readonly release: () => Promise<void>;
}

export interface HoldingProxy {
  /** The proxy's own origin. */
  readonly origin: string;
  /** The same address on the proxy instead of the product: `url`'s path and query kept. */
  readonly via: (url: string) => string;
  /** Pause the next request `match` selects. One pause at a time. */
  readonly hold: (match: (request: HeldRequest) => boolean, waitMs?: number) => RequestPause;
  readonly close: () => Promise<void>;
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host", "content-length"]);

export async function startHoldingProxy(upstreamOrigin: string): Promise<HoldingProxy> {
  const upstream = new URL(upstreamOrigin).origin;
  let armed: { match: (request: HeldRequest) => boolean; arrive: (forward: () => Promise<void>) => void } | undefined;
  const open = new Set<() => void>();

  const server: Server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const held: HeldRequest = { method: incoming.method ?? "GET", path: incoming.url ?? "/", body: Buffer.concat(chunks), headers: incoming.headers };
      const forward = async () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(held.headers)) {
          if (HOP.has(name) || value === undefined) continue;
          for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
        }
        try {
          const answer = await fetch(upstream + held.path, {
            method: held.method,
            headers,
            redirect: "manual",
            ...(held.method === "GET" || held.method === "HEAD" ? {} : { body: held.body }),
          });
          const body = Buffer.from(await answer.arrayBuffer());
          const sent: Record<string, string | string[]> = {};
          answer.headers.forEach((value, name) => {
            if (!HOP.has(name) && name !== "content-encoding") sent[name] = value;
          });
          outgoing.writeHead(answer.status, { ...sent, "content-length": String(body.length) });
          outgoing.end(body);
        } catch {
          outgoing.destroy();
        }
      };
      if (armed?.match(held)) {
        const taken = armed;
        armed = undefined;
        const end = () => outgoing.destroy();
        open.add(end);
        taken.arrive(async () => {
          open.delete(end);
          await forward();
        });
        return;
      }
      void forward();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin,
    via: (url) => {
      const parsed = new URL(url);
      return origin + parsed.pathname + parsed.search;
    },
    hold: (match, waitMs = 20_000) => {
      let forwarder: (() => Promise<void>) | undefined;
      let settle!: (arrived: boolean) => void;
      const started = new Promise<boolean>((resolve) => {
        settle = resolve;
      });
      const timer = setTimeout(() => {
        if (armed?.match === match) armed = undefined;
        settle(false);
      }, waitMs);
      armed = {
        match,
        arrive: (forward) => {
          clearTimeout(timer);
          forwarder = forward;
          settle(true);
        },
      };
      return {
        started,
        release: async () => {
          clearTimeout(timer);
          if (armed?.match === match) armed = undefined;
          settle(false);
          await forwarder?.();
          forwarder = undefined;
        },
      };
    },
    close: async () => {
      armed = undefined;
      for (const end of open) end();
      open.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Which lifecycle operation a request names, by its shape alone: a form POST naming a grant and a token. A disposition of
 * `delete` makes it a write; none makes it a query. A request that carries report fields or an unknown disposition is
 * neither and is never held.
 */
export function lifecycleOperationOf(request: HeldRequest): "query" | "write" | undefined {
  if (request.method !== "POST") return undefined;
  const type = request.headers["content-type"];
  if (typeof type !== "string" || !type.includes("application/x-www-form-urlencoded")) return undefined;
  const form = new URLSearchParams(request.body.toString("utf8"));
  if (form.getAll("grant_id").length !== 1 || form.getAll("token").length !== 1) return undefined;
  if (["report", "instruction_id", "reported_at", "retained_until", "retention_basis", "retention_scope"].some((name) => form.has(name))) return undefined;
  const disposition = form.getAll("pdpp_disposition");
  if (disposition.length === 0) return "query";
  return disposition.length === 1 && disposition[0] === "delete" ? "write" : undefined;
}
