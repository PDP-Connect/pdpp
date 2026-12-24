// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import test from "node:test";
import assert from "node:assert/strict";
import { follow } from "../.github/actions/follow-conformance-suite/follow.mjs";

const id = (letter) => letter.repeat(40);
const old = id("a"), latest = id("b"), newer = id("c"), base = id("d"), branchOid = id("e");
const repository = "example-org/example-product";
const upstream = "/repos/PDP-Connect/pdpp";
const product = "/repos/" + repository;
const title = "hello @someone [click](https://example.invalid) `code` <b>tag</b>";
const bot = {login:"github-actions[bot]", type:"Bot"};

function fixture({ text = `# keep me\r\nPIN=${old}\r\nOTHER=preserved\nSPEC=${old}\n`, newest = latest,
  divergent = false, human = false, kit = `{"suite":"${old}"}`, dispatchStatus = 204, pulls = 200, issues = 200 } = {}) {
  let remote = null, pr = null, issue = null;
  const writes = [], logs = [], warnings = [], summaries = [];
  const json = (object, status = 200) => new Response(JSON.stringify(object), {status});
  const state = { newest, get remote() {return remote;}, get pr() {return pr;}, get issue() {return issue;}, set issue(value) {issue=value;}, set dispatchStatus(value) {dispatchStatus=value;} };
  const fetchImpl = async (value, opts) => {
    const url = new URL(value), path = decodeURIComponent(url.pathname), q = url.searchParams;
    const method = opts.method, body = opts.body ? JSON.parse(opts.body) : undefined;
    assert.equal(url.origin, "https://api.github.com");
    if (method !== "GET") writes.push({path, method, body});
    if (path === upstream + "/commits" && q.get("per_page") === "1") return json([{sha:state.newest}]);
    if (path === upstream + "/commits") return json([{sha:id("1"),commit:{message:title}},{sha:id("9"),commit:{message:"already in the product"}}]);
    if (path === product + "/contents/conformance/kit.json") {
      return json({type:"file",encoding:"base64",content:Buffer.from(q.get("ref") === base ? kit : remote.kit).toString("base64")});
    }
    if (path === product + "/git/refs/heads/conformance/follow-suite" && method === "PATCH") {
      assert.deepEqual(body, {sha:base, force:true}); remote = {oid:base, content:text, kit}; return json({});
    }
    if (path === product) return json({default_branch:"main"});
    if (path === product + "/git/ref/heads/main") return json({object:{sha:base}});
    if (path === product + "/git/ref/heads/conformance/follow-suite") return remote ? json({object:{sha:remote.oid}}) : json({},404);
    if (path === product + "/contents/conformance/suite.env") {
      const contents = q.get("ref") === base ? text : remote.content;
      return json({type:"file",encoding:"base64",content:Buffer.from(contents).toString("base64")});
    }
    if (path.startsWith(upstream + "/compare/")) return json({status:divergent ? "diverged" : "ahead",
      commits:[{sha:id("1"),commit:{message:title}},{sha:id("2"),commit:{message:"second\nbody"}}]});
    if (path.startsWith(product + "/compare/")) return json({commits:[{author:human ? {login:"maintainer",type:"User"} : bot}]});
    if (path === product + "/pulls" && method === "GET") return json(pr ? [pr] : []);
    if (path === product + "/git/refs" && method === "POST") { remote={oid:base,content:text,kit}; return json({}); }
    if (path === "/graphql") {
      const input = body.variables.input;
      assert.equal(input.branch.repositoryNameWithOwner, repository);
      assert.equal(input.expectedHeadOid, remote.oid);
      assert.equal(input.fileChanges.additions[0].path,"conformance/suite.env");
      assert.match(input.message.body,/^Signed-off-by: github-actions\[bot\] /);
      remote = {oid:remote.oid === base ? branchOid : id("f"), content:Buffer.from(input.fileChanges.additions[0].contents,"base64").toString(),
        kit:input.fileChanges.additions[1] ? Buffer.from(input.fileChanges.additions[1].contents,"base64").toString() : remote.kit};
      return json({data:{createCommitOnBranch:{commit:{oid:remote.oid}}}});
    }
    if (path === product + "/pulls" && method === "POST" && pulls !== 200) {
      return json({message:pulls === 403 ? "GitHub Actions is not permitted to create or approve pull requests." : "other"}, pulls);
    }
    if (path.startsWith(product + "/issues") && issues !== 200) return json({message:"Resource not accessible by integration"}, issues);
    if (path === product + "/issues" && method === "GET") {
      assert.equal(q.get("creator"), bot.login);
      return json([{number:3,title:"chore(conformance): measure with the current conformance suite",pull_request:{}}, ...(issue ? [issue] : [])]);
    }
    if (path === product + "/issues" && method === "POST") { issue = {...body, number:8}; return json(issue); }
    if (path === product + "/issues/8" && method === "PATCH") { issue = {...issue, ...body}; return json(issue); }
    if (path === product + "/pulls" && method === "POST") { pr={...body,number:5,base:{ref:body.base}}; return json(pr); }
    if (path === product + "/pulls/5" && method === "PATCH") { pr={...pr,...body}; return json(pr); }
    if (path.includes("/actions/workflows/")) {
      assert.equal(body.ref,"conformance/follow-suite");
      return new Response(null,{status:dispatchStatus});
    }
    throw Error("Unexpected synthetic request: " + method + " " + path);
  };
  const run = (extra = {}) => follow({fetchImpl, env:{GITHUB_TOKEN:"synthetic-only",GITHUB_REPOSITORY:repository,
    PIN_FILE:"conformance/suite.env",PIN_KEYS:"PIN SPEC",...extra}, log:(line)=>logs.push(line),warn:(line)=>warnings.push(line),
    summary:async (line)=>summaries.push(line)});
  return {state,writes,logs,warnings,summaries,run,seedBranch:()=>{remote={oid:branchOid,content:text,kit};},closePr:()=>{pr=null;}};
}

test("a: moves two pin values with signed commit and one PR; preserves all other bytes", async()=>{
  const f=fixture(); await f.run();
  assert.equal(f.state.remote.content,`# keep me\r\nPIN=${latest}\r\nOTHER=preserved\nSPEC=${latest}\n`);
  assert.equal(f.writes.filter(w=>w.path==="/graphql").length,1);
  assert.equal(f.writes.filter(w=>w.path===product+"/pulls").length,1);
});
test("b: advances existing PR; no duplicate branch or PR", async()=>{
  const f=fixture();await f.run();f.state.newest=newer;await f.run();
  assert.equal(f.state.pr.number,5);assert.ok(f.state.remote.content.includes(newer));
  assert.equal(f.writes.filter(w=>w.path===product+"/pulls").length,1);
  assert.equal(f.writes.filter(w=>w.path===product+"/pulls/5").length,1);
});
test("c: equal and divergent pins never write; divergence is warned",async()=>{
  const equal=fixture({newest:old}),d=fixture({divergent:true});await equal.run();await d.run();
  assert.deepEqual(equal.writes,[]);assert.deepEqual(d.writes,[]);assert.match(d.summaries[0],/not an ancestor/);
});
test("d: human's branch is left untouched",async()=>{
  const f=fixture({human:true});f.seedBranch();
  assert.equal((await f.run()).status,"held");assert.match(f.warnings[0],/person/);assert.deepEqual(f.writes,[]);
});
test("e: missing, duplicate, or malformed key refuses before writes",async()=>{
  for(const text of [`PIN=${old}\n`,`PIN=${old}\nPIN=${old}\nSPEC=${old}\n`,`PIN=abc\nSPEC=${old}\n`]){
    const f=fixture({text});await assert.rejects(f.run(),/Missing|Duplicate|40 lower-case/);assert.deepEqual(f.writes,[]);
  }
});
test("f: commit title is inert Markdown text",async()=>{
  const f=fixture();await f.run();const body=f.state.pr.body;
  assert.ok(body.includes("@\u200bsomeone"));assert.ok(body.includes("\\[click\\]\\(https://example.invalid\\)"));
  assert.ok(body.includes("\\`code\\`"));assert.ok(body.includes("&lt;b&gt;tag&lt;/b&gt;"));assert.ok(!body.includes("@someone"));
});
test("g: dry-run has no writes and shows proposed pins and body",async()=>{
  const f=fixture();await f.run({DRY_RUN:"true"});assert.deepEqual(f.writes,[]);assert.ok(f.logs[0].includes("+"+"PIN="+latest));
});
test("h: dispatch each workflow, and identify failure by filename",async()=>{
  const f=fixture();await f.run({DISPATCH:"one.yml two.yaml"});
  assert.equal(f.writes.filter(w=>w.path.includes("/dispatches")).length,2);assert.match(f.state.pr.body,/one.yml, two.yaml/);
  const bad=fixture({dispatchStatus:404});await assert.rejects(bad.run({DISPATCH:"missing.yml"}),/Failed to dispatch workflow: missing.yml/);
});
test("i: other files that state the pinned commit move with it; one that states another stops the run",async()=>{
  const f=fixture();await f.run({ALSO_IN:"conformance/kit.json"});
  assert.equal(f.state.remote.kit,`{"suite":"${latest}"}`);
  const drifted=fixture({kit:`{"suite":"${newer}"}`});
  await assert.rejects(drifted.run({ALSO_IN:"conformance/kit.json"}),/kit.json does not state/);assert.deepEqual(drifted.writes,[]);
});
test("j: the pull request lists only suite commits the product does not have",async()=>{
  const f=fixture();await f.run();assert.ok(f.state.pr.body.includes("someone"));assert.ok(!f.state.pr.body.includes("already in the product"));
});
test("k: a branch left over from a merged pull request starts again from the default branch",async()=>{
  const f=fixture();await f.run();f.closePr();f.state.newest=newer;await f.run();
  assert.equal(f.writes.filter(w=>w.method==="PATCH"&&w.path.includes("/git/refs/")).length,1);
  assert.ok(f.state.remote.content.includes(newer));assert.ok(f.state.pr);
});
test("l: where a workflow may not open a pull request, one issue offers it and the check still starts",async()=>{
  const f=fixture({pulls:403});assert.equal((await f.run({DISPATCH:"one.yml"})).status,"updated");
  assert.equal(f.state.pr,null);
  const url=new URL(/\((https:\/\/github\.com\/[^)]+)\)/.exec(f.state.issue.body)[1]);
  assert.equal(url.pathname,"/"+repository+"/compare/main...conformance/follow-suite");
  assert.equal(url.searchParams.get("body"),"Closes #8");assert.equal(url.searchParams.get("title"),f.state.issue.title);
  assert.ok(f.state.issue.body.includes(latest));
  assert.equal(f.writes.filter(w=>w.path.includes("/dispatches")).length,1);
  const before=f.writes.length;assert.equal((await f.run({DISPATCH:"one.yml"})).status,"offered");assert.equal(f.writes.length,before);
  f.state.newest=newer;await f.run();
  assert.ok(f.state.issue.body.includes(newer));assert.ok(f.state.remote.content.includes(newer));
  assert.equal(f.writes.filter(w=>w.path===product+"/issues").length,1);
});
test("m: without the right to open an issue the run fails and says what to do; another refusal is not hidden",async()=>{
  await assert.rejects(fixture({pulls:403,issues:403}).run(),/neither a pull request nor an issue.*issues: write/);
  const other=fixture({pulls:422});await assert.rejects(other.run(),/POST .*pulls failed \(422\)/);assert.equal(other.state.issue,null);
});
test("n: a run that stopped before its issue was finished is finished by the next one",async()=>{
  const f=fixture({pulls:403,dispatchStatus:500});await assert.rejects(f.run({DISPATCH:"one.yml"}),/Failed to dispatch/);
  assert.equal(f.state.issue,null);
  f.state.dispatchStatus=204;await f.run({DISPATCH:"one.yml"});assert.match(f.state.issue.body,/open its pull request/);
  f.state.issue={...f.state.issue,body:"Move the conformance suite to "+latest};
  assert.equal((await f.run()).status,"updated");assert.match(f.state.issue.body,/open its pull request/);
  assert.equal(f.writes.filter(w=>w.path===product+"/issues").length,1);
});
