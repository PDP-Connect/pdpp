# Count, from the suite's own outputs only (assessment.json, admissions.json, source report.json), per role:
# required records, satisfied (pass), missing, and why. Writes <out>/scoreboard.json.
# Usage: python3 -I scoreboard.py <out dir> <kit target.json>
import collections, json, os, sys

out, target = sys.argv[1:3]
ROLES = ["source-declaration", "declaration-publisher", "collection-runtime", "profile-publisher"]
OPTIONAL = {"should", "should-not", "may"}

def reason_of(row):
    if row["state"] == "not-applicable":
        return "not-in-scope:" + row.get("basis", {}).get("code", "?")
    if row["state"] == "uncovered":
        return "uncovered (statement slot or suite gap)"
    v = row.get("verdict")
    if v == "pass":
        return "pass"
    codes = sorted({(q.get("code") or "none") for q in row.get("reasons", [])})
    return f"{v}: " + " + ".join(codes) if codes else str(v)

board = {"declarations": {}, "runtime": {}, "source": {}}
per_record = collections.defaultdict(collections.Counter)
for name in sorted(os.listdir(os.path.join(out, "assess"))):
    path = os.path.join(out, "assess", name, "assessment.json")
    if not os.path.exists(path):
        board["declarations" if name.startswith("decl-") else "runtime"][name] = {"error": "no assessment"}
        continue
    a = json.load(open(path))
    adm_path = os.path.join(out, "assess", name, "admissions.json")
    adm = json.load(open(adm_path)) if os.path.exists(adm_path) and os.path.getsize(adm_path) else {}
    entry = {}
    for role in ROLES:
        rows = [r for r in a["records"] if r["record"]["role"] == role and r["record"]["level"] not in OPTIONAL]
        reasons = collections.Counter(reason_of(r) for r in rows)
        passed = sum(1 for r in rows if r.get("verdict") == "pass")
        # A record Not applicable by an unmet Core condition is answered, as admissions treats it; one Not applicable
        # because its role is out of scope is not.
        na = sum(1 for r in rows if r["state"] == "not-applicable" and not r.get("basis", {}).get("code", "").startswith("role:"))
        out_of_scope = sum(1 for r in rows if r["state"] == "not-applicable" and r.get("basis", {}).get("code", "").startswith("role:"))
        satisfied = passed + na
        entry[role] = {"required": len(rows), "satisfied": satisfied, "passed": passed, "notApplicable": na,
                       "outOfScope": out_of_scope, "missing": len(rows) - satisfied,
                       "byReason": dict(reasons.most_common()),
                       "missingIds": sorted(r["record"]["id"] for r in rows if r.get("verdict") != "pass" and r["state"] != "not-applicable")}
        if (name.startswith("decl-") and role == "source-declaration") or (name.startswith("runtime-") and role == "collection-runtime"):
            for r in rows:
                per_record[f"{role} {r['record']['id']}"][reason_of(r)] += 1
    for role in adm.get("roles", []):
        entry[role["role"]]["admissions"] = {
            "registeredEligible": role["registered"]["eligible"],
            "blockers": [f"{b['item']}: {b['reason']}" + (f" {b['requirementIds']}" if b["requirementIds"] else "") for b in role["registered"]["blockers"]],
        }
    board["declarations" if name.startswith("decl-") else "runtime"][name] = entry
for key in sorted(os.listdir(os.path.join(out, "source"))) if os.path.isdir(os.path.join(out, "source")) else []:
    p = os.path.join(out, "source", key, "report.json")
    if os.path.exists(p):
        r = json.load(open(p))
        ev = collections.Counter(e["result"] for e in r.get("declaration_evidence", []))
        board["source"][key] = {"status": r["status"], "declarationStatus": r.get("declaration", {}).get("status"),
                                "issues": sorted({i["code"] for i in r.get("declaration", {}).get("issues", [])}),
                                "declarationEvidence": dict(ev)}
board["perRecord"] = {k: dict(v) for k, v in sorted(per_record.items())}
json.dump(board, open(os.path.join(out, "scoreboard.json"), "w"), indent=1)

decl = board["declarations"]
n = len(decl)
sat = collections.Counter(e["source-declaration"]["satisfied"] for e in decl.values() if "source-declaration" in e)
print(f"source-declaration: {n} declarations; required {next(iter(decl.values()))['source-declaration']['required'] if n else 0} each; satisfied per declaration: {dict(sorted(sat.items()))}")
for k, v in board["perRecord"].items():
    if k.startswith("source-declaration"):
        print(f"  {k}: {v}")
src = collections.Counter((v["status"], tuple(v["issues"])) for v in board["source"].values())
print(f"source runner: {dict(src)}")
for name, e in board["runtime"].items():
    cr = e.get("collection-runtime", {})
    print(f"{name}: collection-runtime required {cr.get('required')}, satisfied {cr.get('satisfied')}, missing {cr.get('missing')}: {cr.get('byReason')}")
