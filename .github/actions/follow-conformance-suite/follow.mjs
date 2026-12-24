// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const upstream = "/repos/PDP-Connect/pdpp";
const suite = "packages/conformance-suite";
const branch = "conformance/follow-suite";
const sha = /^[0-9a-f]{40}$/;
const defaultSignOff = "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>";
const defaultTitle = "chore(conformance): measure with the current conformance suite";
const words = (value = "") => value.trim().split(/\s+/).filter(Boolean);
const fail = (message) => { throw new Error(message); };
const pinPath = (value) => {
  if (!value || value.split("/").some((part) => !part || part === "." || part === "..") ||
      !/^[A-Za-z0-9_./-]+$/.test(value) || value.startsWith(".github/")) fail("Invalid pin-file path");
  return value.split("/").map(encodeURIComponent).join("/");
};

export function parsePins(text, keys, newest) {
  const values = new Map();
  if (!keys.length || new Set(keys).size !== keys.length || keys.some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))) {
    fail("pin-keys must contain distinct environment variable names");
  }
  const lines = text.split(/(\r?\n)/);
  for (let i = 0; i < lines.length; i += 2) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(lines[i]);
    if (!match || !keys.includes(match[1])) continue;
    const [, key, value] = match;
    if (values.has(key)) fail(`Duplicate pin key: ${key}`);
    if (!sha.test(value)) fail(`Expected 40 lower-case hex for ${key}`);
    values.set(key, value);
    lines[i] = `${key}=${newest}`;
  }
  for (const key of keys) if (!values.has(key)) fail(`Missing pin key: ${key}`);
  if (new Set(values.values()).size !== 1) fail("Named pin keys disagree; maintainers must align the existing pins first");
  return { old: values.values().next().value, next: lines.join(""), values };
}

function markdown(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200b").replace(/[\\`\[\]()!*_#]/g, "\\$&");
}

export async function follow({ fetchImpl = fetch, env = process.env, log = console.log, warn = console.warn,
  summary = async (message) => { if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, message + "\n"); } } = {}) {
  const token = env.GITHUB_TOKEN, repository = env.GITHUB_REPOSITORY;
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "")) fail("Missing token or caller repository");
  const file = env.PIN_FILE, keys = words(env.PIN_KEYS);
  const alsoIn = words(env.ALSO_IN);
  for (const path of [file, ...alsoIn]) pinPath(path);
  if (new Set([file, ...alsoIn]).size !== alsoIn.length + 1) fail("A file is named twice");
  const dispatch = words(env.DISPATCH);
  if (dispatch.some((name) => !/^[A-Za-z0-9_.-]+\.ya?ml$/.test(name))) fail("Invalid dispatch workflow filename");
  const signOff = env.SIGN_OFF || defaultSignOff, title = env.PR_TITLE || defaultTitle;
  const identity = /^([A-Za-z0-9_-]+\[bot\]) <[^\r\n<>]+>$/.exec(signOff)?.[1];
  if (!identity || /[\r\n]/.test(title)) fail("Provide a valid bot sign-off and one-line title");
  const dryRun = env.DRY_RUN === "true";
  const local = "/repos/" + repository;
  const api = async (path, method = "GET", body, optional = false) => {
    if (dryRun && method !== "GET") fail("Dry run attempted a write");
    const response = await fetchImpl("https://api.github.com" + path, {
      method, redirect: "error", headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", ...(body ? {"Content-Type": "application/json"} : {}) },
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) {
      const said = await response.json().catch(() => null);
      throw Object.assign(new Error(`GitHub API ${method} ${path} failed (${response.status})`),
        {status:response.status, said:String(said?.message ?? "")});
    }
    if (response.status === 204) return null;
    return response.json();
  };
  const pages = async (path, field) => {
    const all = [];
    for (let page = 1; ; page++) {
      const next = await api(path + (path.includes("?") ? "&" : "?") + `per_page=100&page=${page}`);
      const entries = field ? next[field] : next;
      if (!Array.isArray(entries)) fail("Unexpected paginated GitHub response");
      all.push(...entries);
      if (entries.length < 100) return all;
    }
  };
  const compare = (root, from, to) => root + "/compare/" + encodeURIComponent(from) + "..." + encodeURIComponent(to);
  const textAt = async (path, ref) => {
    const result = await api(local + "/contents/" + pinPath(path) + "?ref=" + encodeURIComponent(ref));
    if (result.type !== "file" || result.encoding !== "base64") fail("Pin must be a normal small repository file");
    const bytes = Buffer.from(result.content, "base64"), text = bytes.toString("utf8");
    if (!Buffer.from(text).equals(bytes)) fail("Pin file is not valid UTF-8");
    return text;
  };
  const pinAt = async (ref, newest) => parsePins(await textAt(file, ref), keys, newest);
  // The other files must state the pinned commit; one that does not has drifted and needs a person.
  const othersAt = async (ref, old, newest) => {
    const changed = [];
    for (const path of alsoIn) {
      const text = await textAt(path, ref);
      if (!text.includes(old)) fail(`${path} does not state the pinned suite commit`);
      changed.push({path, text: text.replaceAll(old, newest)});
    }
    return changed;
  };
  // Where a repository does not let a workflow open pull requests, one open issue offers the change instead.
  const noIssues = (error) => [403, 404, 410].includes(error.status);
  const openNotice = async () => (await pages(local + "/issues?state=open&creator=" + encodeURIComponent(identity)))
    .find((issue) => !issue.pull_request && issue.title === title);
  // An issue whose text was not finished does not count, so the next run finishes it.
  const isOffered = async () => {
    const text = String((await openNotice().catch((error) => { if (noIssues(error)) return null; throw error; }))?.body ?? "");
    return text.includes("[open its pull request](") && text.includes(newest);
  };
  const offerInIssue = async (base, body) => {
    const notice = await openNotice().then((found) => found ?? api(local + "/issues", "POST", {title, body})).catch((error) => {
      if (!noIssues(error)) throw error;
      fail(`GitHub lets this workflow open neither a pull request nor an issue. The change is on the branch ${branch}: open its pull request by hand, or give the workflow "issues: write".`);
    });
    const open = `https://github.com/${repository}/compare/${encodeURIComponent(base)}...${branch}?` +
      new URLSearchParams({expand:"1", title, body:`Closes #${notice.number}`}).toString().replaceAll("+", "%20");
    await api(local + "/issues/" + notice.number, "PATCH", {body:
      `This repository does not let a workflow open pull requests. The change is ready on the branch \`${branch}\`: [open its pull request](${open}).\n\n${body}`});
  };
  const newest = (await api(upstream + "/commits?path=" + suite + "&per_page=1"))[0]?.sha;
  if (!sha.test(newest ?? "")) fail("No newest suite commit returned");
  const product = await api(local), base = product.default_branch;
  if (!base) fail("Caller repository default branch missing");
  const baseRef = await api(local + "/git/ref/heads/" + encodeURIComponent(base));
  const baseHead = baseRef.object.sha;
  if (!sha.test(baseHead)) fail("Invalid base head");
  const original = await pinAt(baseHead, newest);
  if (original.old === newest) return {status:"equal"};
  const changesPath = compare(upstream, original.old, newest), changes = await api(changesPath);
  if (changes.status !== "ahead") {
    const message = "Pinned suite commit is not an ancestor of the newest default-branch suite commit; no change.";
    warn(message); await summary(message); return {status:"diverged"};
  }
  const existing = await api(local + "/git/ref/heads/" + encodeURIComponent(branch), "GET", undefined, true);
  const prs = await pages(local + "/pulls?state=open&head=" + encodeURIComponent(repository.split("/")[0] + ":" + branch));
  if (prs.length > 1 || (prs.length && (!existing || prs[0].base.ref !== base))) fail("Existing pull request has unexpected branch or base");
  let head = baseHead, current = original;
  if (existing) {
    head = existing.object.sha;
    if (!sha.test(head)) fail("Invalid follower branch head");
    const commits = await pages(compare(local, baseHead, head), "commits");
    if (commits.some((commit) => commit.author?.login !== identity || commit.author?.type !== "Bot")) {
      const message = prs.length
        ? `A person has added commits to ${branch}; no change. Merge or close its pull request to continue.`
        : `${branch} holds a person's commits and has no open pull request; no change. Delete the branch to continue.`;
      warn(message); await summary(message); return {status:"held"};
    }
    if (!prs.length) {
      // An issue that already offers this very change waits for a person; say it once, not every week.
      if ((await pinAt(head, newest)).old === newest && await isOffered()) return {status:"offered"};
      // Otherwise the branch is left over from an earlier pull request: start again from the default branch.
      head = baseHead;
    }
    current = await pinAt(head, newest);
    if (current.old !== original.old && current.old !== newest &&
        (await api(compare(upstream, current.old, newest))).status !== "ahead") {
      const message = "Follower branch pin is not an ancestor of the newest suite commit; no change.";
      warn(message); await summary(message); return {status:"diverged"};
    }
  }
  const others = current.old === newest ? [] : await othersAt(head, current.old, newest);
  // The newest 100 commits that touch the suite, less those the product already has.
  const since = new Set((await pages(changesPath, "commits")).map((commit) => commit.sha));
  const selected = (await api(upstream + "/commits?path=" + suite + "&sha=" + newest + "&per_page=100"))
    .filter((commit) => since.has(commit.sha))
    .map((commit) => markdown(String(commit.commit.message).split(/\r?\n/, 1)[0]));
  const link = (id) => `[${id}](https://github.com/PDP-Connect/pdpp/commit/${id})`;
  const body = [
    `Move the conformance suite from ${link(original.old)} to ${link(newest)}.`,
    "", "Suite changes:", ...selected.slice(0, 40).map((line) => "- " + line),
    ...(selected.length > 40 ? [`- and ${selected.length - 40} more`] : []), "",
    "Rules can be new or stricter, so a rule that fails here can be a true gap in the product. Do not loosen the product's recorded result to make this green without reading why.",
    ...(dispatch.length ? ["", "Workflows to dispatch: " + dispatch.join(", ")] : []),
  ].join("\n");
  if (dryRun) {
    // Only report changed pin lines, never unrelated file content.
    log(`--- ${file}\n+++ ${file}\n` + [...current.values].map(([key, value]) => `-${key}=${value}\n+${key}=${newest}`).join("\n"));
    for (const {path} of others) log(`${path}: ${current.old} -> ${newest}`);
    log(title); log(body); return {status:"dry-run"};
  }
  if (!existing) await api(local + "/git/refs", "POST", {ref:"refs/heads/" + branch, sha:baseHead});
  else if (existing.object.sha !== head) {
    await api(local + "/git/refs/heads/" + encodeURIComponent(branch), "PATCH", {sha:head, force:true});
  }
  if (current.old !== newest) {
    const response = await api("/graphql", "POST", {
      query:"mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
      variables:{input:{branch:{repositoryNameWithOwner:repository, branchName:branch}, expectedHeadOid:head,
        message:{headline:title, body:"Signed-off-by: " + signOff},
        fileChanges:{additions:[{path:file, text:current.next}, ...others].map((entry) => (
          {path:entry.path, contents:Buffer.from(entry.text).toString("base64")}))}}},
    });
    if (response.errors?.length || !sha.test(response.data?.createCommitOnBranch?.commit?.oid ?? "")) {
      fail("Signed branch commit failed; branch may have changed, no overwrite attempted");
    }
  }
  let refused = false;
  if (prs.length) await api(local + "/pulls/" + prs[0].number, "PATCH", {title, body});
  else {
    try { await api(local + "/pulls", "POST", {title, body, head:branch, base}); }
    catch (error) {
      if (error.status !== 403 || !/not permitted to create/.test(error.said ?? "")) throw error;
      refused = true;
    }
  }
  for (const workflow of dispatch) {
    try { await api(local + "/actions/workflows/" + encodeURIComponent(workflow) + "/dispatches", "POST", {ref:branch}); }
    catch { fail("Failed to dispatch workflow: " + workflow); }
  }
  // Last, because a finished issue tells later runs that everything before it is done.
  if (refused) await offerInIssue(base, body);
  return {status:"updated"};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await follow(); }
  catch (error) { console.error(String(error.message).replaceAll(process.env.GITHUB_TOKEN || "\0", "[redacted]")); process.exitCode = 1; }
}
