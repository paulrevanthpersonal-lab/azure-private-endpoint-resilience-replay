import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { analyzeEvidence, evidenceRecords, renderReport } from "../core.mjs";
import { scenarios } from "../scenarios.mjs";

const scenarioById = id => scenarios.find(scenario => scenario.id === id);
const incident = id => structuredClone(scenarioById(id).stages[1].snapshot);

test("replays healthy, misconfigured and recovered Azure DNS links", () => {
  const stages = scenarioById("dns-link").stages;
  assert.deepEqual(stages.map(stage => analyzeEvidence(stage.snapshot).verifiedCount), [2, 1, 2]);
  const { rows } = analyzeEvidence(stages[1].snapshot);
  assert.deepEqual(rows.map(row => row.code), ["verified", "zone-link"]);
  assert.deepEqual(rows[1].evidence, ["PE-01", "ZONE-01", "DNS-02", "READ-02"]);
});

test("keeps transport failure separate from a DNS finding", () => {
  const result = analyzeEvidence(incident("transport"));
  assert.equal(result.rows[1].network.dns.answers[0], result.bundle.endpoint.privateIp);
  assert.equal(result.rows[1].code, "transport");
  assert.equal(result.verifiedCount, 1);
});

test("blocks connectivity verification when the endpoint awaits approval", () => {
  const { rows, verifiedCount } = analyzeEvidence(incident("approval"));
  assert.equal(verifiedCount, 0);
  assert.deepEqual(rows.map(row => row.code), ["approval", "approval"]);
});

test("leaves missing observations unresolved", () => {
  const scenario = scenarioById("incomplete");
  assert.equal(analyzeEvidence(scenario.stages[2].snapshot).rows[1].code, "insufficient");
});

test("classifies custom DNS and in-progress links independently", () => {
  const custom = incident("dns-link");
  custom.networks[1].dnsMode = "custom";
  assert.equal(analyzeEvidence(custom).rows[1].code, "dns-mismatch");
  const pending = incident("dns-link");
  pending.zone.links.push({ network: "peered", state: "in-progress" });
  assert.equal(analyzeEvidence(pending).rows[1].code, "zone-provisioning");
});

test("does not verify mixed or unrelated destination addresses", () => {
  const mixed = incident("transport");
  mixed.networks[1].dns.answers.push("203.0.113.27");
  assert.equal(analyzeEvidence(mixed).rows[1].code, "dns-mismatch");
  const wrongTarget = incident("transport");
  wrongTarget.networks[1].probe.status = "ok";
  wrongTarget.networks[1].probe.targetIp = "10.10.2.44";
  assert.equal(analyzeEvidence(wrongTarget).rows[1].code, "insufficient");
});

test("distinguishes private HTTP error from DNS and transport", () => {
  const input = incident("transport");
  input.networks[1].probe.status = "http-error";
  assert.equal(analyzeEvidence(input).rows[1].code, "http-error");
});

test("does not verify a successful HTTP response with the wrong Blob contents", () => {
  const input = incident("transport");
  input.networks[1].probe.status = "content-mismatch";
  const result = analyzeEvidence(input);
  assert.equal(result.rows[1].code, "content-mismatch");
  assert.equal(result.verifiedCount, 1);
});

test("treats a DNS timeout as resolver trouble even when the link is missing", () => {
  const input = incident("dns-link");
  input.networks[1].dns.status = "timeout";
  input.networks[1].dns.answers = [];
  assert.equal(analyzeEvidence(input).rows[1].code, "resolver");
});

test("rejects malformed captures, mismatched hosts, ambiguous evidence IDs and unsupported IPs", () => {
  assert.throws(() => analyzeEvidence({ version: 2 }), /version 1/);
  const input = incident("dns-link");
  input.networks[1].dns.host = "unrelated.blob.core.windows.net";
  assert.throws(() => analyzeEvidence(input), /DNS evidence must match/);
  input.networks[1].dns.host = input.hostname;
  input.networks[1].dns.id = input.endpoint.id;
  assert.throws(() => analyzeEvidence(input), /Duplicate evidence ID/);
  input.endpoint.privateIp = "203.0.113.27";
  assert.throws(() => analyzeEvidence(input), /RFC 1918/);
});

test("keeps every finding citation resolvable and reproduces the checked-in report", async () => {
  const input = incident("dns-link");
  const { rows } = analyzeEvidence(input);
  const available = new Set(evidenceRecords(input).map(record => record.id));
  for (const row of rows) assert.ok(row.evidence.every(id => available.has(id)));
  assert.equal(renderReport(input), await readFile(new URL("../examples/dns-link-incident.md", import.meta.url), "utf8"));
});

test("escapes Markdown interpolation and leaves records as JSON", () => {
  const input = incident("dns-link");
  input.label = "<script>example</script>";
  input.networks[1].label = "# [peer](https://example.test)";
  const report = renderReport(input);
  assert.doesNotMatch(report, /<script>/);
  assert.match(report, /## \\# \\\[peer\\\]/);
});
