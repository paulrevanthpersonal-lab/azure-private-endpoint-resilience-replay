import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyRecovery } from '../verify-recovery.mjs';

function capture(name, capturedAt) {
  return { ...JSON.parse(readFileSync(new URL('../examples/dns-link-' + name + '.json', import.meta.url))), capturedAt };
}

test('confirms recovery only from ordered captures of the same endpoint with two verified reads', () => {
  const baseline = capture('follow-up', '2026-11-29T00:00:00Z');
  const incident = capture('incident', '2026-11-29T00:02:00Z');
  const recovery = capture('follow-up', '2026-11-29T00:05:00Z');
  const report = verifyRecovery(baseline, incident, recovery);
  assert.equal(report.outcome, 'verified');
  assert.equal(report.incidentToVerificationMs, 180000);
  assert.equal(verifyRecovery(baseline, incident, {...incident, capturedAt: recovery.capturedAt}).outcome, 'insufficient-evidence');
  assert.throws(() => verifyRecovery(baseline, recovery, incident), /timestamps/);
});
