const hostname = "cloudatlaslab.blob.core.windows.net";
const privateIp = "10.10.2.4";

function snapshot(label, { approved = "approved", peeredLink = true, failure = null } = {}) {
  const primary = {
    id: "primary", label: "Primary network", dnsMode: "azure",
    dns: { id: "DNS-01", host: hostname, status: "resolved", answers: [privateIp] },
    probe: { id: "READ-01", host: hostname, targetIp: privateIp, status: "ok" },
  };
  const peered = {
    id: "peered", label: "Peered network", dnsMode: "azure",
    dns: { id: "DNS-02", host: hostname, status: "resolved", answers: [privateIp] },
    probe: { id: "READ-02", host: hostname, targetIp: privateIp, status: "ok" },
  };
  if (failure === "public") {
    peered.dns.answers = ["203.0.113.27"];
    peered.probe.targetIp = "203.0.113.27";
    peered.probe.status = "http-error";
  }
  if (failure === "transport") peered.probe.status = "timeout";
  if (failure === "missing") peered.dns = peered.probe = null;
  if (failure === "approval") {
    primary.dns = primary.probe = null;
    peered.dns = peered.probe = null;
  }
  return {
    version: 1, label, hostname,
    endpoint: { id: "PE-01", state: approved, privateIp },
    zone: {
      id: "ZONE-01", name: "privatelink.blob.core.windows.net",
      links: [
        { network: "primary", state: "completed" },
        ...(peeredLink ? [{ network: "peered", state: "completed" }] : []),
      ],
    },
    networks: [primary, peered],
  };
}

function unresolved(label) {
  return {
    label, status: "Held", description: "Verification stays open until the team can collect sufficient evidence.",
    snapshot: snapshot(label, { failure: "missing" }),
  };
}

const baseline = { label: "Baseline", status: "Healthy", description: "Both client networks resolve the private address and can read the synthetic attachment.", snapshot: snapshot("Healthy baseline") };
const verified = { label: "Verified fix", status: "Verified", description: "The peered network is linked to the private DNS zone, and a new probe confirms the Blob read.", snapshot: snapshot("DNS link restored") };

export const scenarios = [
  {
    id: "dns-link", name: "Missing DNS zone link", subtitle: "One network takes the wrong path.",
    stages: [baseline, {
      label: "Incident", status: "Degraded", description: "The peered network resolves the storage hostname to a different address after losing its DNS zone link.",
      snapshot: snapshot("Missing private DNS zone link", { peeredLink: false, failure: "public" }),
    }, verified],
  },
  {
    id: "transport", name: "Private path timeout", subtitle: "DNS is healthy. The connection fails.",
    stages: [baseline, {
      label: "Incident", status: "Degraded", description: "Both clients get the same private DNS answer, but the peered client's Blob read times out.",
      snapshot: snapshot("Private path timeout", { failure: "transport" }),
    }, {
      label: "Verified fix", status: "Verified", description: "A new test confirms private access after the lab path is repaired.",
      snapshot: snapshot("Private path recovered"),
    }],
  },
  {
    id: "approval", name: "Pending endpoint approval", subtitle: "The connection needs a resource owner.",
    stages: [baseline, {
      label: "Incident", status: "Degraded", description: "In this hypothetical replacement, the endpoint connection has not been approved.",
      snapshot: snapshot("Endpoint connection pending", { approved: "pending", failure: "approval" }),
    }, {
      label: "Verified fix", status: "Verified", description: "Approval is granted and both clients verify a private read.",
      snapshot: snapshot("Endpoint connection approved"),
    }],
  },
  {
    id: "incomplete", name: "Incomplete evidence", subtitle: "The safest result is sometimes unknown.",
    stages: [baseline, {
      label: "Incident", status: "Investigating", description: "The reported failure has an endpoint snapshot and primary network evidence. The peer's sample was never captured.",
      snapshot: snapshot("Missing peered network samples", { failure: "missing" }),
    }, unresolved("Review pending")],
  },
];
