# Stand-in for a suite reader of OCI-published documents (the suite's source runner takes only an HTTPS/loopback URL
# and follows no redirects, so it cannot read ghcr.io). Reads, for each connector named on argv as key:version, the
# public OCI manifest at ghcr.io/pdp-connect/connector/<key>:<version>, fetches the layer titled
# source-declaration.json, checks its bytes against the layer digest the registry pins, and writes
#   <out>/<key>/source-declaration.json and <out>/index.json  (key, version, manifest digest, layer digest, size).
# It changes no byte. Usage: python3 -I fetch-published.py <out-dir> <key:version>...
import hashlib, json, os, sys, urllib.request

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
index = []

def get(url, token, accept=None):
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", **({"Accept": accept} if accept else {})})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read(), dict(r.headers)

for arg in sys.argv[2:]:
    key, version = arg.split(":", 1)
    repo = f"pdp-connect/connector/{key}"
    row = {"key": key, "version": version}
    try:
        tok = json.load(urllib.request.urlopen(f"https://ghcr.io/token?scope=repository:{repo}:pull", timeout=30))["token"]
        body, headers = get(f"https://ghcr.io/v2/{repo}/manifests/{version}", tok, "application/vnd.oci.image.manifest.v1+json")
        row["manifestDigest"] = "sha256:" + hashlib.sha256(body).hexdigest()
        manifest = json.loads(body)
        # The declaration is an OCI referrer of the connector manifest (publish workflow `oras attach`): referrers API
        # first, then the OCI tag-schema fallback tag sha256-<hex>, the order the installer follows.
        layer, ref_manifest = None, None
        subject = row["manifestDigest"]
        ART = "application/vnd.pdpp.connector.source-declaration.v1+json"
        candidates = []
        try:
            idx, _ = get(f"https://ghcr.io/v2/{repo}/referrers/{subject}", tok, "application/vnd.oci.image.index.v1+json")
            candidates = [m["digest"] for m in json.loads(idx).get("manifests", []) if m.get("artifactType") == ART]
            row["via"] = "referrers-api"
        except Exception:
            try:
                idx, _ = get(f"https://ghcr.io/v2/{repo}/manifests/sha256-{subject.split(':')[1]}", tok, "application/vnd.oci.image.index.v1+json")
                candidates = [m["digest"] for m in json.loads(idx).get("manifests", []) if m.get("artifactType") == ART]
                row["via"] = "tag-schema"
            except Exception as e:
                row["via"] = f"none {type(e).__name__}"
        if len(candidates) > 1:
            row["referrers"] = candidates
        for cand in candidates[:1]:
            body2, _ = get(f"https://ghcr.io/v2/{repo}/manifests/{cand}", tok, "application/vnd.oci.image.manifest.v1+json")
            ref_manifest = json.loads(body2)
            row["referrerDigest"] = cand
            layer = next((l for l in ref_manifest.get("layers", []) if l.get("mediaType") == ART), None)
        if not layer:
            row["result"] = "no-source-declaration-layer"
        else:
            data, _ = get(f"https://ghcr.io/v2/{repo}/blobs/{layer['digest']}", tok)
            digest = "sha256:" + hashlib.sha256(data).hexdigest()
            row.update(layerDigest=layer["digest"], size=len(data))
            if digest != layer["digest"]:
                row["result"] = f"digest-mismatch {digest}"
            else:
                os.makedirs(os.path.join(out, key), exist_ok=True)
                open(os.path.join(out, key, "source-declaration.json"), "wb").write(data)
                row["result"] = "ok"
    except Exception as e:  # noqa: BLE001 - the row records why the document is missing
        row["result"] = f"error {type(e).__name__}: {e}"
    index.append(row)
    print(json.dumps(row))
json.dump(index, open(os.path.join(out, "index.json"), "w"), indent=1)
