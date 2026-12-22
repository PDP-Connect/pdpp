import { appendFileSync, existsSync } from "node:fs";
import http from "node:http";
const LOCAL = "/home/tnunamak/.tmp/jobs1222";
const F = existsSync(LOCAL) ? `${LOCAL}/fetchlog.txt` : "/tmp/pdpp-fetchlog.txt";
const out = (o) => { try { appendFileSync(F, JSON.stringify(o) + "\n"); } catch {} };
const real = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url ?? input); const body = init.body === undefined ? undefined : String(init.body).slice(0, 4000);
  const r = await real(input, init);
  let text = ""; try { text = (await r.clone().text()).slice(0, 6000); } catch {}
  out({ t: Date.now(), m: init.method ?? "GET", url, body, s: r.status, text }); return r;
};
const oreq = http.request;
http.request = function (...a) {
  const req = oreq.apply(this, a); const parts = []; const w = req.write.bind(req), e = req.end.bind(req);
  req.write = (c, ...x) => { if (c) parts.push(Buffer.from(c)); return w(c, ...x); };
  req.end = (c, ...x) => { if (c && typeof c !== "function") parts.push(Buffer.from(c)); return e(c, ...x); };
  req.on("response", (res) => { const b = []; res.on("data", (d) => b.push(Buffer.from(d))); res.on("end", () => out({ t: Date.now(), h: 1, m: req.method, url: `${req.host}${req.path}`, body: Buffer.concat(parts).toString().slice(0, 4000), s: res.statusCode, text: Buffer.concat(b).toString().slice(0, 6000) })); });
  return req;
};
globalThis.__mark = (id) => out({ t: Date.now(), CASE: id });
