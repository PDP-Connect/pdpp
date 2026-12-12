#!/usr/bin/env bash
# Assess pinned published declarations and synthetic connector transcripts.
# run.sh --kit <config dir> --out <empty dir> [--only <connector>...]
set -euo pipefail
intake=$(cd "$(dirname "$0")" && pwd)
suite=$(cd "$intake/../.." && pwd)
kit= out= only=()
while (( $# )); do
  case "$1" in
    --kit) kit=$(cd "$2" && pwd); shift 2 ;;
    --out) out=$2; shift 2 ;;
    --only) only+=("$2"); shift 2 ;;
    *) echo "unsupported option $1" >&2; exit 64 ;;
  esac
done
[[ -n "$kit" && -n "$out" ]] || { echo "usage: run.sh --kit DIR --out DIR [--only CONNECTOR]" >&2; exit 64; }
mkdir -p "$out"; out=$(cd "$out" && pwd)
[[ -z "$(ls -A "$out")" ]] || { echo "out dir $out is not empty" >&2; exit 64; }
repo=$(cd "$kit/.." && pwd)
tsx=$(cd "$suite" && node -p "require.resolve('tsx')")
target="$out/target.json"
cp "$kit/target.json" "$target"
printf 'suite %s\nkit %s\n' "$(git -C "$suite" rev-parse HEAD)" "$(git -C "$repo" rev-parse HEAD)" > "$out/run-revisions.txt"
log() { printf '%s connectors-intake: %s\n' "$(date -u +%FT%TZ)" "$*" | tee -a "$out/run.log" >&2; }
want() { (( ${#only[@]} == 0 )) && return 0; local c; for c in "${only[@]}"; do [[ $c == "$1" ]] && return 0; done; return 1; }
srv_pid=
cleanup() { if [[ -n "$srv_pid" ]]; then kill "$srv_pid" 2>/dev/null || true; fi; }
trap cleanup EXIT

# 1. Published declarations, by digest.
mapfile -t decls < <(python3 -I -c "import json,sys;[print(d['connector']+':'+d['version']) for d in json.load(open(sys.argv[1]))['declarations']]" "$target")
sel=(); for d in "${decls[@]}"; do want "${d%%:*}" && sel+=("$d"); done
(( ${#sel[@]} > 0 )) || { log "no matching declaration"; exit 64; }
log "fetching ${#sel[@]} published declarations"
nice -n 19 ionice -c3 python3 -I "$intake/fetch-published.py" "$out/published" "${sel[@]}" > "$out/fetch.log" 2>&1
python3 -I - "$target" "$out/published/index.json" > "$out/pin-check.txt" <<'PY' || { log "a published declaration differs from its pin"; cat "$out/pin-check.txt" >&2; exit 65; }
import json, sys
pins = {d["connector"]: d for d in json.load(open(sys.argv[1]))["declarations"]}
bad = 0
for row in json.load(open(sys.argv[2])):
    pin = pins[row["key"]]
    ok = row["result"] == "ok" and row.get("layerDigest") == pin["declarationDigest"] and row.get("manifestDigest") == pin["manifestDigest"]
    print(row["key"], "pinned" if ok else f"DIFFERS {row}")
    bad += not ok
sys.exit(1 if bad else 0)
PY

# Loopback document host for the source runner (it takes a URL and follows no redirects).
coproc DOCUMENT_HOST {
  cd "$out/published"
  exec python3 -I -c '
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
with ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler) as server:
    print(server.server_port, flush=True)
    server.serve_forever()
' 2> "$out/doc-host.log"
}
srv_pid=$DOCUMENT_HOST_PID
read -r -t 10 -u "${DOCUMENT_HOST[0]}" port

suite_cli() { (cd "$suite" && nice -n 19 ionice -c3 node --import "$tsx" "$@"); }

assess() { # <name> <target-config.json>
  local name=$1 cfg=$2 dir=$out/assess/$1
  mkdir -p "$dir"
  local status=0
  suite_cli "$intake/assess.ts" "$cfg" "$dir/assessment.json" > "$dir/suite.stdout" 2> "$dir/suite.stderr" || status=$?
  echo "$status" > "$dir/exit"
  if [[ -f "$dir/assessment.json" ]]; then
    python3 -I - "$dir" <<'PY'
import json, os, sys
d = sys.argv[1]
a = json.load(open(os.path.join(d, "assessment.json")))
json.dump({"roles": ["source-declaration"], "specificationVersion": a["spec"]["revision"], "reportSubjectId": a["subject"]["id"],
           "reportSubjectVersion": a["subject"]["version"], "suiteRevision": a["suite"]["revision"]}, open(os.path.join(d, "intake.json"), "w"), indent=1)
PY
    status=0
    suite_cli src/cli.ts admissions --report "$dir/assessment.json" --intake "$dir/intake.json" > "$dir/admissions.json" 2> "$dir/admissions.stderr" || status=$?
    echo "$status" > "$dir/admissions.exit"
    [[ -s "$dir/admissions.json" ]] || { cat "$dir/admissions.stderr" >&2; exit 65; }
  else
    cat "$dir/suite.stderr" >&2
    exit 65
  fi
}

# 2. Each declaration: suite assessment (sourceArtifacts family) and the source runner (URL + sha256).
for row in "${sel[@]}"; do
  key=${row%%:*}
  python3 -I - "$target" "$out/published/$key" "$port" "$key" <<'PYCONFIG'
import json, sys
from pathlib import Path
target, directory, port, key = sys.argv[1:]
directory = Path(directory)
entry = next(row for row in json.load(open(target))["declarations"] if row["connector"] == key)
version = entry["version"]
declaration = {
    "url": f"http://127.0.0.1:{port}/{key}/source-declaration.json",
    "sha256": entry["declarationDigest"].removeprefix("sha256:"),
}
(directory / "target-config.json").write_text(json.dumps({
    "targetId": f"data-connectors/{key}", "targetVersion": version, "declaration": declaration,
}))
(directory / "source-target.json").write_text(json.dumps({
    "data": "synthetic", "deployment_revision": f"{key}-{version}", "declaration": declaration,
    "endpoint_inventory": {"complete": True, "endpoints": []},
}))
PYCONFIG
  log "$key: assessment"
  assess "decl-$key" "$out/published/$key/target-config.json"
  mkdir -p "$out/source/$key"
  status=0
  suite_cli src/source-cli.ts --target "$out/published/$key/source-target.json" --allow-target-reads --json "$out/source/$key/report.json" \
    > "$out/source/$key/stdout" 2> "$out/source/$key/stderr" || status=$?
  echo "$status" > "$out/source/$key/exit"
  [[ -s "$out/source/$key/report.json" ]] || { cat "$out/source/$key/stderr" >&2; exit 65; }
done

# 3. Runtime runs on synthetic inputs, then the suite's runtime-record check on the captured output.
mapfile -t runs < <(python3 -I -c "import json,sys;[print(json.dumps(r)) for r in json.load(open(sys.argv[1]))['runtimeRuns']]" "$target")
for r in "${runs[@]}"; do
  key=$(python3 -I -c "import json,sys;print(json.loads(sys.argv[1])['connector'])" "$r")
  want "$key" || continue
  dir=$(python3 -I -c "import json,sys;print(json.loads(sys.argv[1])['dir'])" "$r")
  env=$(python3 -I - "$r" "$repo" "$intake/fixtures" "$out/runtime/$key/home" <<'PY'
import json, sys
run, repo, fixtures, home = sys.argv[1:5]
env = {"HOME": home}
for k, v in json.loads(run)["env"].items():
    env[k] = v.replace("fixture:", fixtures + "/", 1) if v.startswith("fixture:") else v.replace("repo:", repo + "/", 1)
print(json.dumps(env))
PY
)
  mkdir -p "$out/runtime/$key/home"
  log "$key: connector run on synthetic input"
  nice -n 19 ionice -c3 node "$intake/run-connector.mjs" "$repo" "$dir" "$out/runtime/$key" "$env"
  python3 -I - "$out/runtime/$key/exit.json" <<'PYEXIT'
import json, sys
status = json.load(open(sys.argv[1]))
if status != {"code": 0, "signal": None}:
    sys.exit(f"Fixture connector did not exit successfully: {status}")
PYEXIT
  python3 -I - "$out/published/$key/target-config.json" "$out/runtime/$key" "$target" > "$out/runtime/$key/target-config.json" <<'PYCONFIG'
import json, sys
source, runtime, kit = sys.argv[1:]
config = json.load(open(source))
config["targetId"] += "-runtime"
config["targetVersion"] = json.load(open(kit))["version"][:10]
config["transcript"] = {"file": runtime + "/transcript.jsonl", "normalized": runtime + "/runtime-output.json"}
print(json.dumps(config))
PYCONFIG
  assess "runtime-$key" "$out/runtime/$key/target-config.json"
done

# 4. Count.
python3 -I "$intake/scoreboard.py" "$out" "$target" | tee "$out/scoreboard.txt"

# Retain the bytes, reports and exit statuses behind the summary.
(
  cd "$out"
  sha256sum target.json run-revisions.txt
  find published assess source -type f -print0 | sort -z | xargs -0 -r sha256sum
  if [[ -d runtime ]]; then
    find runtime -type d -name home -prune -o -type f -print0 | sort -z | xargs -0 -r sha256sum
  fi
  sha256sum fetch.log pin-check.txt scoreboard.json
) > "$out/capture-sha256.txt"
