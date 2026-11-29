import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { analyzeEvidence } from './core.mjs';

export function verifyRecovery(baseline, incident, recovery) {
  const captures = [baseline, incident, recovery].map(analyzeEvidence);
  const times = captures.map(({ bundle }) => Date.parse(bundle.capturedAt));
  if (times.some(time => !Number.isFinite(time)) || times[0] >= times[1] || times[1] >= times[2]) {
    throw new Error('Captures need timestamps in baseline, incident, recovery order.');
  }
  const networkIds = ({ bundle }) => bundle.networks.map(network => network.id).sort().join(',');
  if (captures.some(capture => capture.bundle.hostname !== baseline.hostname
      || capture.bundle.endpoint.privateIp !== baseline.endpoint.privateIp
      || networkIds(capture) !== networkIds(captures[0]))) {
    throw new Error('All captures must describe the same hostname, private IP, and client networks.');
  }
  const [before, fault, after] = captures;
  const affected = fault.rows.filter(row => row.code === 'zone-link');
  const verified = before.verifiedCount === 2 && fault.verifiedCount === 1
    && affected.length === 1 && after.verifiedCount === 2;
  return {
    schema: 'private-endpoint-recovery/v1',
    hostname: baseline.hostname,
    outcome: verified ? 'verified' : 'insufficient-evidence',
    affectedNetwork: affected.length === 1 ? affected[0].network.id : null,
    incidentToVerificationMs: verified ? times[2] - times[1] : null,
    captures: captures.map(({ bundle, rows }) => ({
      capturedAt: bundle.capturedAt,
      findings: rows.map(({ network, code, evidence }) => ({ network: network.id, code, evidence }))
    }))
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const paths = process.argv.slice(2);
    if (paths.length !== 3) throw new Error('Usage: node verify-recovery.mjs BASELINE.json INCIDENT.json RECOVERY.json');
    const [baseline, incident, recovery] = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, 'utf8'))));
    const report = verifyRecovery(baseline, incident, recovery);
    console.log(JSON.stringify(report, null, 2));
    if (report.outcome !== 'verified') process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
