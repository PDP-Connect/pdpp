# Stand-in for the suite reading a run transcript (gap G3): the suite's runtime-record check reads one JSON document
# {formatVersion, streams[{name, primary_key}], records[]}. This wraps, without changing them, every RECORD line the
# connector wrote (transcript.jsonl, raw stdout) and takes each stream's primary_key from the connector's PUBLISHED
# source declaration (OCI referrer bytes), not from the kit.
# Usage: python3 -I runtime-document.py <transcript.jsonl> <out.json> < verified-declaration.json
import json, sys
transcript, out = sys.argv[1:3]
decl = json.load(sys.stdin.buffer)
records = []
for line in open(transcript, "rb"):
    try:
        message = json.loads(line)
    except ValueError:
        continue
    if isinstance(message, dict) and message.get("type") == "RECORD":
        records.append(message)
doc = {"formatVersion": 1, "streams": [{"name": s["name"], "primary_key": s["primary_key"]} for s in decl["streams"]],
       "records": records}
open(out, "w").write(json.dumps(doc, indent=1, ensure_ascii=False) + "\n")
