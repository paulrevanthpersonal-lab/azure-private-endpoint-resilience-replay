"""Run only against the explicitly selected lab subscription and Terraform state."""

import argparse
import datetime
import json
from pathlib import Path
import shlex
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ZONE = "privatelink.blob.core.windows.net"


def command_json(*command):
    return json.loads(subprocess.check_output(command, cwd=HERE, text=True))


def az(subscription, *command):
    return command_json("az", *command, "--subscription", subscription, "--only-show-errors", "--output", "json")


def run_probe(subscription, group, vm, host, network, mode):
    arguments = shlex.join([host, network, mode])
    script = f"python3 - {arguments} <<'REPLAY_PYTHON'\n{(HERE / 'blob_probe.py').read_text()}\nREPLAY_PYTHON\n"
    result = az(subscription, "vm", "run-command", "invoke", "--resource-group", group,
                "--name", vm, "--command-id", "RunShellScript", "--scripts", script)
    for record in result.get("value", []):
        for line in record.get("message", "").splitlines():
            if line.startswith("REPLAY_RESULT="):
                return json.loads(line.removeprefix("REPLAY_RESULT="))
    raise RuntimeError(f"No probe output for the {network} client. Check VM agent, outbound connectivity, and role assignment.")


def capture(subscription, label, seed):
    outputs = {key: result["value"] for key, result in command_json("terraform", "output", "-json").items()}
    group, host, clients = (outputs[key] for key in ("resource_group", "storage_hostname", "client_vm_names"))
    if seed:
        seeded = run_probe(subscription, group, clients["primary"], host, "primary", "seed")
        if (seeded.get("probe") or {}).get("status") != "ok":
            raise RuntimeError("The primary managed identity did not verify the seeded lab object.")

    endpoint = az(subscription, "network", "private-endpoint", "show", "--resource-group", group,
                  "--name", outputs["endpoint_name"])
    connections = endpoint.get("privateLinkServiceConnections", [])
    connection_state = connections[0]["privateLinkServiceConnectionState"]["status"].lower()
    links = az(subscription, "network", "private-dns", "link", "vnet", "list",
               "--resource-group", group, "--zone-name", ZONE)
    network_names = {f"replay-{client}": client for client in clients}
    captured_links = []
    for link in links:
        name = link["virtualNetwork"]["id"].rsplit("/", 1)[-1].lower()
        if name in network_names:
            state = link.get("virtualNetworkLinkState", "")
            if state not in {"Completed", "InProgress"}:
                raise RuntimeError(f"Unexpected zone link state for {network_names[name]}.")
            captured_links.append({"network": network_names[name],
                                   "state": "completed" if state == "Completed" else "in-progress"})

    return {
        "version": 1,
        "label": label,
        "capturedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "hostname": host,
        "endpoint": {"id": "PE-LIVE", "state": connection_state, "privateIp": outputs["private_ip"]},
        "zone": {"id": "ZONE-LIVE", "name": ZONE, "links": captured_links},
        "networks": [run_probe(subscription, group, clients[network], host, network, "read")
                     for network in ("primary", "peered")],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--subscription", required=True)
    parser.add_argument("--label", required=True)
    parser.add_argument("--seed", action="store_true", help="Create the synthetic container and object before capturing.")
    arguments = parser.parse_args()
    try:
        print(json.dumps(capture(arguments.subscription, arguments.label, arguments.seed), indent=2))
    except (subprocess.CalledProcessError, KeyError, ValueError, RuntimeError) as error:
        print(f"Lab capture failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
