# Copyright The PDP-Connect Contributors
# SPDX-License-Identifier: Apache-2.0
"""Example public client. Its credential cache belongs to one fixture session."""

import base64
import hashlib
import http.client
import json
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urlsplit

origin, directory, action, argument = sys.argv[1:]
server = urlsplit(origin)
assert server.scheme == "http" and server.hostname == "127.0.0.1"
cache = Path(directory) / "credential.json"


def request(method, path, form=None, headers=None):
    connection = http.client.HTTPConnection(server.hostname, server.port, timeout=5)
    try:
        headers = dict(headers or {})
        if form is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        connection.request(method, path, urlencode(form) if form is not None else None, headers)
        response = connection.getresponse()
        payload = response.read()
        return response, json.loads(payload) if payload else {}
    finally:
        connection.close()


def authorize(selection):
    _, meta = request("GET", "/.well-known/oauth-authorization-server")
    supported = meta.get("authorization_details_types_supported")
    if not isinstance(supported, list) or selection["type"] not in supported:
        return {"ok": False, "status": 0}
    # This example only makes ordinary Core authorizations.
    if "processing_permissions" in selection:
        return {"ok": False, "status": 0}
    verifier = secrets.token_urlsafe(32)
    state = secrets.token_urlsafe()
    common = {"client_id": "fixture-client", "redirect_uri": origin + "/callback"}
    params = dict(common, response_type="code", code_challenge_method="S256", state=state,
                  code_challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("="),
                  authorization_details=json.dumps([selection]))
    binding = os.environ.get("PDPP_EXAMPLE_BINDING", "query")
    if binding == "par":
        pushed, result = request("POST", urlsplit(meta["pushed_authorization_request_endpoint"]).path, params)
        if pushed.status != 201:
            return {"ok": False, "status": pushed.status}
        params = {"client_id": common["client_id"], "request_uri": result["request_uri"]}
    endpoint = urlsplit(meta["authorization_endpoint"]).path
    redirected, _ = (request("POST", endpoint, params) if binding == "form"
                     else request("GET", endpoint + "?" + urlencode(params)))
    if redirected.status != 302:
        return {"ok": False, "status": redirected.status}
    location = urlsplit(redirected.getheader("Location"))
    returned = parse_qs(location.query)
    if (location.scheme, location.netloc, location.path) != ("http", server.netloc, "/callback") or returned.get("state") != [state]:
        return {"ok": False, "status": 0}
    response, result = request("POST", urlsplit(meta["token_endpoint"]).path, dict(common,
                               grant_type="authorization_code", code=returned["code"][0], code_verifier=verifier))
    if response.status == 200:
        cache.write_text(json.dumps(result))
    return {"ok": response.status == 200, "status": response.status}


def read(args):
    # Before an authorization action, the suite provisions this ordinary read credential.
    credential = json.loads(cache.read_text()) if cache.exists() else {"access_token": os.environ["PDPP_INITIAL_TOKEN"]}
    if not credential:
        return {"ok": False, "status": 0}
    details = credential.get("authorization_details")
    kind = details[0]["grant"]["source"]["kind"] if details else None
    if details and kind != "connector":
        return {"ok": False, "status": 0}
    path = "/v1/streams/" + quote(args["stream"], safe="") + "/records"
    query = {"changes_since": "beginning"} if action == "baseline" else {}
    if args.get("cursor") is not None:
        query = {"cursor": args["cursor"]}
    seen = set()
    while True:
        endpoint = path + ("?" + urlencode(query) if query else "")
        response, result = request("GET", endpoint, headers={"Authorization": "Bearer " + credential["access_token"], "PDPP-Version": "0.1"})
        if action != "baseline" or response.status != 200 or response.getheader("PDPP-Version") != "0.1" or not result.get("has_more"):
            break
        cursor = result.get("next_cursor")
        if not cursor or cursor in seen:
            return {"ok": False, "status": response.status}
        seen.add(cursor)
        query = {"cursor": cursor}
    if response.status == 401 and 'error="invalid_token"' in response.getheader("WWW-Authenticate", ""):
        cache.write_text("{}")
    error = result.get("error", {})
    return {"ok": response.status == 200 and response.getheader("PDPP-Version") == "0.1", "status": response.status,
            "errorCode": error.get("code"), "errorType": error.get("type"), "sourceKindRead": kind}


print(json.dumps((authorize if action == "authorize" else read)(json.loads(argument))))
