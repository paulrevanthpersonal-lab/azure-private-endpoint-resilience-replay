const endpointStates = new Set(["approved", "pending", "rejected", "disconnected"]);
const probeStates = new Set(["ok", "timeout", "http-error", "content-mismatch"]);
const dnsStates = new Set(["resolved", "nxdomain", "timeout"]);
const dnsModes = new Set(["azure", "custom", "unknown"]);
const linkStates = new Set(["completed", "in-progress"]);
const safeId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/;
const blobHostname = /^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/;

function check(condition, message) {
  if (!condition) throw new TypeError(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIPv4(value) {
  return typeof value === "string" && /^\d{1,3}(\.\d{1,3}){3}$/.test(value)
    && value.split(".").every(part => Number(part) <= 255 && String(Number(part)) === part);
}

function isPrivateIPv4(value) {
  if (!isIPv4(value)) return false;
  const [first, second] = value.split(".").map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function readable(value, max) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    && !/[\u0000-\u001F\u007F]/u.test(value);
}

export function validateBundle(bundle) {
  check(isObject(bundle) && bundle.version === 1, "Expected a version 1 evidence bundle.");
  check(readable(bundle.label, 120), "A bundle label of 1–120 characters is required.");
  check(typeof bundle.hostname === "string" && blobHostname.test(bundle.hostname), "Use a public-Azure Blob hostname such as example.blob.core.windows.net.");
  check(isObject(bundle.endpoint), "Endpoint metadata is required.");
  check(endpointStates.has(bundle.endpoint.state), "Endpoint state must be approved, pending, rejected, or disconnected.");
  check(isPrivateIPv4(bundle.endpoint.privateIp), "Endpoint privateIp must be an RFC 1918 IPv4 address.");
  check(Array.isArray(bundle.networks) && bundle.networks.length === 2, "Exactly two client networks are required.");
  check(bundle.zone === null || isObject(bundle.zone), "Zone must be an object or null.");

  const names = new Set();
  const evidence = new Set();
  const add = (record, kind) => {
    check(typeof record.id === "string" && safeId.test(record.id), `${kind} evidence needs a valid ID.`);
    check(!evidence.has(record.id), `Duplicate evidence ID: ${record.id}.`);
    evidence.add(record.id);
  };
  add(bundle.endpoint, "Endpoint");

  if (bundle.zone) {
    add(bundle.zone, "Zone");
    check(bundle.zone.name === "privatelink.blob.core.windows.net", "Use the Azure Blob private DNS zone.");
    check(Array.isArray(bundle.zone.links) && bundle.zone.links.length <= 100, "Zone links must be an array of up to 100 records.");
    const links = new Set();
    for (const link of bundle.zone.links) {
      check(isObject(link) && typeof link.network === "string" && safeId.test(link.network)
        && linkStates.has(link.state), "Zone links need a network ID and a valid state.");
      check(!links.has(link.network), `Duplicate zone link for ${link.network}.`);
      links.add(link.network);
    }
  }

  for (const network of bundle.networks) {
    check(isObject(network) && typeof network.id === "string" && safeId.test(network.id)
      && readable(network.label, 36), "Each network must have an ID and a short label.");
    check(!names.has(network.id), `Duplicate network ID: ${network.id}.`);
    names.add(network.id);
    check(dnsModes.has(network.dnsMode), "A network DNS mode must be azure, custom, or unknown.");
    check(network.dns === null || isObject(network.dns), "Network DNS evidence must be an object or null.");
    check(network.probe === null || isObject(network.probe), "Network probe evidence must be an object or null.");

    if (network.dns) {
      const dns = network.dns;
      add(dns, "DNS");
      check(dns.host === bundle.hostname && dnsStates.has(dns.status), "DNS evidence must match the hostname and a supported DNS status.");
      check(Array.isArray(dns.answers) && dns.answers.length <= 20 && dns.answers.every(isIPv4)
        && new Set(dns.answers).size === dns.answers.length, "DNS answers must be up to 20 distinct IPv4 addresses.");
      check((dns.status === "resolved") === (dns.answers.length > 0), "DNS answers must agree with the DNS result.");
    }
    if (network.probe) {
      const probe = network.probe;
      add(probe, "Probe");
      check(probe.host === bundle.hostname && probeStates.has(probe.status)
        && isIPv4(probe.targetIp), "Probe evidence must match the hostname and include a supported status and IPv4 target.");
    }
  }
  return bundle;
}

function classify(network, bundle) {
  const { endpoint, zone } = bundle;
  const { dns, probe } = network;
  const result = (code, tone, title, detail, action, records) => ({
    code, tone, title, detail, action, evidence: records.filter(Boolean).map(record => record.id),
  });

  if (endpoint.state !== "approved") {
    return result("approval", "fail", "Endpoint approval required",
      `Private Link connection state is ${endpoint.state}.`,
      "Ask the resource owner to resolve approval, then collect fresh DNS and read results.", [endpoint]);
  }
  if (!dns) {
    return result("insufficient", "unknown", "DNS evidence missing",
      "There is no DNS sample for this client network.",
      "Run a DNS lookup from the affected client against the Blob hostname.", [endpoint]);
  }
  if (dns.status === "timeout") {
    return result("resolver", "warn", "DNS resolver timed out",
      "The lookup returned no DNS response. Resolver reachability needs a separate check.",
      "Check the client's DNS server and collect a new lookup before assessing zone links.", [dns]);
  }
  const privateAnswer = dns.answers.length === 1 && dns.answers[0] === endpoint.privateIp;
  if (!privateAnswer) {
    const link = zone?.links.find(item => item.network === network.id);
    if (zone && network.dnsMode === "azure" && !link) {
      return result("zone-link", "fail", "Private DNS zone link missing",
        "The client lookup did not return the expected private endpoint IP, and its network is absent from the zone link snapshot.",
        "Review the private zone link in Terraform. After the approved change, rerun the same lookup and Blob read.", [endpoint, zone, dns, probe]);
    }
    if (link?.state === "in-progress" && network.dnsMode === "azure") {
      return result("zone-provisioning", "warn", "DNS zone link is provisioning",
        "The network has a link, but the snapshot shows it is still provisioning.",
        "Wait for link completion and retry from a fresh resolver context.", [endpoint, zone, dns]);
    }
    return result("dns-mismatch", "warn", "Unexpected DNS answer",
      "The lookup does not resolve exclusively to the private endpoint IP.",
      "Check the owner record and resolver path. For custom DNS, verify the forwarding configuration.", [endpoint, zone, dns, probe]);
  }
  if (!probe || probe.targetIp !== endpoint.privateIp) {
    return result("insufficient", "unknown", "Private read evidence missing",
      "DNS resolves to the private IP, but there is no Blob read captured against that address.",
      "Repeat the same synthetic Blob read and record the connected IP.", [endpoint, dns, probe]);
  }
  if (probe.status === "timeout") {
    return result("transport", "fail", "Private path timed out",
      "DNS is correct. The supplied read attempt timed out against the private endpoint IP.",
      "Check routes, peering, network rules, and the failing transport stage before making a change.", [endpoint, dns, probe]);
  }
  if (probe.status === "http-error") {
    return result("http-error", "warn", "Private service returned an HTTP error",
      "The probe reached the expected private address and received an HTTP error.",
      "Inspect the status and logs for the synthetic read, including identity and storage access.", [endpoint, dns, probe]);
  }
  if (probe.status === "content-mismatch") {
    return result("content-mismatch", "warn", "Blob contents did not match the fixture",
      "The private read returned a response, but the contents did not match the expected object.",
      "Verify the container, object identity, and seeded contents before closing the incident.", [endpoint, dns, probe]);
  }
  return result("verified", "pass", "Private Blob read verified",
    "The client resolved the expected private address and the reported Blob read completed against that address.",
    "Preserve both samples with the incident record.", [endpoint, dns, probe]);
}

export function analyzeEvidence(input) {
  const bundle = validateBundle(input);
  const rows = bundle.networks.map(network => ({
    network,
    ...classify(network, bundle),
  }));
  const verifiedCount = rows.filter(row => row.code === "verified").length;
  return { bundle, rows, verifiedCount };
}

export function evidenceRecords(bundle) {
  const endpoint = { id: bundle.endpoint.id, type: "Private endpoint", value: bundle.endpoint };
  const zone = bundle.zone && { id: bundle.zone.id, type: "Private DNS zone", value: bundle.zone };
  const observations = bundle.networks.flatMap(network => [
    network.dns && { id: network.dns.id, type: `DNS lookup · ${network.label}`, value: network.dns },
    network.probe && { id: network.probe.id, type: `Blob read · ${network.label}`, value: network.probe },
  ]);
  return [endpoint, zone, ...observations].filter(Boolean);
}

function markdownText(value) {
  return value.replace(/[\\`*_{}\[\]<>#!|~]/g, character => `\\${character}`);
}

export function renderReport(input) {
  const { bundle, rows, verifiedCount } = analyzeEvidence(input);
  const findings = rows.flatMap(row => [
    `## ${markdownText(row.network.label)}`,
    "",
    `**${row.title}**`,
    "",
    row.detail,
    "",
    `Next step: ${row.action}`,
    "",
    `Evidence: ${row.evidence.map(id => `\`${id}\``).join(", ")}`,
    "",
  ]);
  const records = evidenceRecords(bundle).flatMap(record => [
    `### ${record.id} · ${markdownText(record.type)}`,
    "",
    "\`\`\`json",
    JSON.stringify(record.value, null, 2),
    "\`\`\`",
    "",
  ]);
  return [
    "# Azure Private Endpoint · Incident Report",
    "",
    `**Snapshot:** ${markdownText(bundle.label)}`,
    `**Hostname:** ${bundle.hostname}`,
    `**Expected private IP:** ${bundle.endpoint.privateIp}`,
    `**Verified client reads:** ${verifiedCount} of ${rows.length}`,
    "",
    "This report classifies the supplied observations. It does not perform live Azure probes.",
    "",
    ...findings,
    "## Source records",
    "",
    ...records,
  ].join("\n");
}
