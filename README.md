# Azure Private Endpoint Resilience Replay

**One storage endpoint. Two client networks. One missing DNS link.**

A browser-based Azure networking lab that turns two client snapshots into a diagnosis and an evidence-backed incident report. Replay the included cases, import your own redacted JSON, or use the same analyzer from the command line.

![Animated diagram showing a healthy baseline, a failed DNS link, and the verified fix](assets/azure-incident-replay.gif)

[Open the live demo](https://paulrevanthpersonal-lab.github.io/azure-private-endpoint-resilience-replay/) · [View the portfolio](https://paulrevanthpersonal-lab.github.io/azure-private-endpoint-resilience-replay/portfolio/) · [Sample incident report](examples/dns-link-incident.md) · [Azure sandbox guide](lab/README.md) · [Static diagram](assets/azure-network-evidence.png)

## The problem in plain language

Imagine two classrooms need to collect supplies from the same room. One classroom's directions point to the right door. The other classroom's directions point outside the building. The supply room is open, but the second classroom still can't get in.

In this lab, the directions are DNS, the classrooms are Azure virtual networks, and the supply room is an Azure Blob Storage private endpoint. Both networks can reach each other through peering. One network loses its link to the private DNS zone, so it no longer resolves the hostname to the private address. The analyzer asks three separate questions:

1. **Is the private endpoint approved?**
2. **Does each client get the expected private IP when it looks up the storage hostname?**
3. **Can a client read the known Blob over that private IP?**

The third question matters. The correct address can still lead to a connection timeout or an access error. The tool shows which check produced each finding. [Microsoft's private endpoint DNS troubleshooting guide](https://learn.microsoft.com/en-us/troubleshoot/azure/private-link/troubleshoot-private-endpoint-dns-resolution)

## What is implemented

| Component | What it does |
|---|---|
| Replay console | Shows two networks at baseline, during an incident, and at follow-up. Includes a clickable stage timeline and motion that respects reduced-motion settings. |
| Connectivity map | Displays the expected private IP and what each client actually resolved. |
| Evidence inspector | Opens the endpoint, zone, DNS, or Blob read record that supports each finding. |
| File import | Validates a local evidence bundle and analyzes it in the browser. |
| Report export | Downloads Markdown with the findings, suggested verification steps, and source records. |
| Command line | Produces the same report from JSON using Node.js. |
| Azure sandbox | Includes Terraform and a Python capture tool for an optional, billable, operator-run reproduction. |

The application runs on fixture data without Azure credentials, network probes, or API calls. It is deterministic and has no model dependency. The Azure Terraform and guest-side probe are provided for a future subscription-backed run. The checked-in evidence and diagram are fictional and the cloud deployment has yet to be executed.

## Run locally

Requirements are **Python 3** for the local web server, a browser, and **Node.js 20+** for tests or the command line. The browser app requires no installation. From this repository:

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [localhost:8080](http://localhost:8080/). To review a different scenario, use the list on the left. Use **Baseline**, **Incident**, and **Verified fix** to inspect each stage at your own pace. **Play replay** advances through them automatically. With reduced motion enabled, the control advances one stage at a time.

To inspect an outside capture, select **Import evidence** and try [the missing-link example](examples/dns-link-incident.json). Select a finding's evidence ID to review the source. **Export report** downloads the result for the current stage. The app processes the selected file in memory and sends it nowhere.

## Two-minute demo

| Time | What to show | What to say |
|---|---|---|
| 0:00–0:20 | Open **Missing DNS zone link** and select **Baseline**. | “Two clients can read the same Blob privately. They both resolve it to 10.10.2.4.” |
| 0:20–0:45 | Select **Incident**. Compare the two addresses in the map. | “Only the peered client gets a different answer. The endpoint is still approved.” |
| 0:45–1:10 | Open references `ZONE-01` and `DNS-02`. | “The zone snapshot omits the peered network. The client's DNS response agrees with that finding.” |
| 1:10–1:30 | Select **Verified fix**. Compare the DNS and read result. | “The link is back and a new read confirms private access. Both networks are verified again.” |
| 1:30–1:55 | Switch to **Private path timeout** and export a report. | “This time DNS is correct and the read times out. The tool points to the private path rather than reusing the DNS diagnosis.” |

## What the cases teach

| Scenario | Result the analyzer expects | Why |
|---|---|---|
| Missing DNS zone link | **1 of 2** verified during the incident, **2 of 2** after follow-up | The affected client gives a different DNS answer and its network is absent from the zone snapshot. |
| Private path timeout | **1 of 2** verified during the incident | The affected client resolves the correct private IP. The read attempt timed out against that address. |
| Pending endpoint approval | **0 of 2** verified during the incident | Endpoint approval is required before the tool can interpret the capture as verified. |
| Incomplete evidence | **1 of 2** verified, with the second client unverified | The endpoint and primary client were captured. No peer sample supports a diagnosis. |

The reserved address `203.0.113.27` is illustrative. The fixture hostname is shown as evidence only. The browser never queries it.

## Diagnose a bundle from the command line

```sh
node analyze.mjs examples/dns-link-incident.json
node analyze.mjs examples/dns-link-follow-up.json > follow-up-report.md
node --test
```

From the [incident report](examples/dns-link-incident.md):

> **Private DNS zone link missing**
>
> The client lookup did not return the expected private endpoint IP, and its network is absent from the zone link snapshot.
>
> Evidence: `PE-01`, `ZONE-01`, `DNS-02`, `READ-02`

The [follow-up report](examples/dns-link-follow-up.md) records verified reads from both client networks. Keep the incident and follow-up reports together to show why support closed the case.

## Evidence bundle format

Start with [a complete sample](examples/dns-link-incident.json). Version 1 supports one public-Azure Blob hostname, an RFC 1918 IPv4 private endpoint, and exactly two client networks.

| Field | Required information |
|---|---|
| `version` and `label` | Schema version `1` and a short snapshot label. |
| `hostname` | The storage hostname, such as `cloudatlaslab.blob.core.windows.net`. |
| `endpoint` | Unique evidence ID, connection state, and the endpoint's assigned private IPv4 address. |
| `zone` | Zone name and link state by network. Use `null` for unknown zone information. |
| `networks` | Exactly two network IDs and labels, DNS mode, and DNS and read observations. Use `null` for an uncaptured observation. |
| `dns` | Evidence ID, same hostname, result, and an array of distinct IPv4 answers. |
| `probe` | Evidence ID, same hostname, connected or attempted IPv4 target, and result. `ok` means a known Blob was read successfully over that address. |

Keep IDs unique across the endpoint, zone, and network observations. Captures may include timestamps or local metadata. Review reports before sharing, since source records can carry that metadata into the report. The current analyzer compares supplied observations. It cannot independently confirm when or where an imported file was collected.

## Architecture

```mermaid
flowchart LR
    A["Built-in replay fixtures"] --> V["Version 1 schema checks"]
    B["Redacted JSON file"] --> V
    C["Optional Terraform and Azure VM probe"] --> B
    V --> D["Evidence rules"]
    D --> E["Network comparison"]
    D --> F["Cited Markdown report"]
    E --> G["Inspect source evidence"]
```

The browser and command line call the same modules. The rules check approval, DNS, and the target read in that order. Custom DNS and incomplete snapshots receive uncertainty or review findings where applicable. The project currently analyzes Blob endpoints in public Azure with IPv4 and does not model ExpressRoute, custom resolver topologies, Storage Queue, sovereign cloud names, or routing policy decisions.

## Project map

| Path | Purpose |
|---|---|
| `index.html`, `style.css`, `app.mjs` | Responsive interface, replay controls, evidence viewer, import, and export |
| `core.mjs` | Shared validation, deterministic classification, and Markdown rendering |
| `scenarios.mjs`, `examples/` | Fictional scenarios, uploadable inputs, and sample reports |
| `analyze.mjs`, `tests/` | Command-line entry point and automated checks |
| `lab/` | Optional Azure infrastructure, managed-identity Blob probe, and capture adapter |
| `assets/` | Animated replay diagram and still image |

## Verify the project

Run `node --test` to check the healthy, degraded, and recovered paths. The tests also cover malformed evidence, duplicate IDs, unexpected hostnames, mixed DNS answers, correct DNS with a failed private connection, and reproducible report output.

The Terraform configuration passed local formatting and validation checks against the locked AzureRM provider. GitHub Actions repeats those checks without an Azure account. A live Azure deployment and capture remain optional.

For a manual browser check, replay the three missing-link stages, import the pending-approval example, and export the resulting report. Look for a matching pair of approval findings in the download. After any user interface change, repeat this on a narrow screen and check that the complete flow remains accessible with the keyboard.

To collect live Azure evidence, use an isolated subscription or sandbox resource group and follow the [Azure lab walkthrough](lab/README.md). The walkthrough uses managed identity and a disposable synthetic Blob. Review the price estimate and teardown before provisioning.

## Budget and first paid pilot

| Allocation | USD ceiling |
|---|---:|
| Local app, reports, and CLI | $0 |
| Azure sandbox compute and disks | $35 |
| Azure Private Link, DNS, and storage | $25 |
| Optional model experiments | $15 |
| Optional demo hosting or domain | $15 |
| Buyer discovery or pilot preparation | $20 |
| Reserve | $90 |
| **Total ceiling** | **$200** |

The local build costs nothing beyond your existing computer and internet access. The estimate is a set of allowances. Compute, disks, public IPs, DNS, and Private Link can incur charges in Azure. Price your own region and delete the isolated resource group after the lab. [Azure Private Link pricing](https://azure.microsoft.com/pricing/details/private-link/) · [Azure DNS pricing](https://azure.microsoft.com/pricing/details/dns/)

**First paid offer to test** · **$99** for an assisted review of one Azure Blob hostname from up to two client networks. Find five small Azure migration or support consultancies. Show the two-page incident-and-fix example, then ask how the team collected that evidence on its last client escalation.

The prospect gets one evidence report, one review call, and a verified next step if their observations support one. The customer runs live probes and owns any changes. Scope a fixed fee before the review, keep the inputs redacted, and ask whether the report should be used on a second case. The quoted price is a test offer. No pilot outcomes are claimed.

## Interview talking points

- **What I built:** One browser and command-line analyzer for two-network Azure Blob observations.
- **Why the evidence matters:** A green endpoint approval and a correct DNS answer answer different questions from a successful authenticated Blob read.
- **How I verified it:** Automated scenario and input validation tests, a reproducible incident report, and a public demo backed by fictional evidence.
- **What I'd measure in Azure:** Classification accuracy across captured cases, minutes from the first evidence bundle to a correct finding, and the before-and-after Blob read result.

Use the three-stage recording and the sample report to show what the tooling actually proves. Add any timing or customer outcome to your résumé only after measuring and documenting it.
