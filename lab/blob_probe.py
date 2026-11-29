"""Guest-side probe. It uses the VM managed identity and writes one sanitized result."""

import datetime
import http.client
import json
import re
import socket
import ssl
import sys
import urllib.parse
import urllib.request

BODY = b"CloudAtlas replay fixture\n"
CONTAINER = "/replay-demo"
BLOB = f"{CONTAINER}/attachment.txt"


def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def load_token():
    query = urllib.parse.urlencode({"api-version": "2018-02-01", "resource": "https://storage.azure.com/"})
    request = urllib.request.Request(
        f"http://169.254.169.254/metadata/identity/oauth2/token?{query}",
        headers={"Metadata": "true"},
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=8) as response:
        return json.load(response)["access_token"]


def blob_request(host, target, method, path, token, payload=None):
    headers = {
        "Authorization": f"Bearer {token}",
        "x-ms-version": "2023-11-03",
    }
    if payload is not None:
        headers["x-ms-blob-type"] = "BlockBlob"
    connection = http.client.HTTPSConnection(host, timeout=12)
    context = ssl.create_default_context()
    try:
        with socket.create_connection((target, 443), timeout=12) as sock:
            with context.wrap_socket(sock, server_hostname=host) as secure_sock:
                connection.sock = secure_sock
                connection.request(method, path, body=payload, headers=headers)
                response = connection.getresponse()
                return response.status, response.getheader("x-ms-error-code"), response.read(len(BODY) + 1)
    finally:
        connection.close()


def run(host, client, mode):
    network = {
        "id": client,
        "label": "Primary network" if client == "primary" else "Peered network",
        "dnsMode": "azure",
        "dns": {"id": f"DNS-{client}", "host": host, "capturedAt": timestamp(), "status": "resolved", "answers": []},
        "probe": None,
    }
    dns = network["dns"]
    try:
        dns["answers"] = sorted({
            record[4][0] for record in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)
        })
    except socket.gaierror as error:
        dns["status"] = "nxdomain" if error.errno == socket.EAI_NONAME else "timeout"
        return network
    if not dns["answers"]:
        dns["status"] = "nxdomain"
        return network
    if len(dns["answers"]) != 1:
        return network

    target = dns["answers"][0]
    token = load_token()
    result = {"id": f"READ-{client}", "host": host, "targetIp": target, "capturedAt": timestamp()}
    network["probe"] = result
    try:
        if mode == "seed":
            status, error_code, _ = blob_request(host, target, "PUT", f"{CONTAINER}?restype=container", token)
            if status != 201 and not (status == 409 and error_code == "ContainerAlreadyExists"):
                raise RuntimeError(f"Could not create lab container. HTTP {status}.")
            status, _, _ = blob_request(host, target, "PUT", BLOB, token, BODY)
            if status != 201:
                raise RuntimeError(f"Could not seed lab blob. HTTP {status}.")
        status, error_code, body = blob_request(host, target, "GET", BLOB, token)
        result["httpStatus"] = status
        if status == 200:
            result["status"] = "ok" if body == BODY else "content-mismatch"
        else:
            result["status"] = "http-error"
        if error_code:
            result["serviceCode"] = error_code
        elif status == 200 and body != BODY:
            result["serviceCode"] = "UnexpectedFixtureContent"
    except TimeoutError:
        result["status"] = "timeout"
    except OSError:
        # The browser can still show the DNS outcome. Preserve uncertainty about transport.
        network["probe"] = None
    return network


def main():
    host, client, mode = sys.argv[1:]
    if not re.fullmatch(r"[a-z0-9]{3,24}\.blob\.core\.windows\.net", host):
        raise ValueError("Expected a lab Azure Blob hostname.")
    if client not in {"primary", "peered"} or mode not in {"read", "seed"}:
        raise ValueError("Unsupported lab client or mode.")
    print("REPLAY_RESULT=" + json.dumps(run(host, client, mode), separators=(",", ":")))


if __name__ == "__main__":
    main()
