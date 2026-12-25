import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAlertTransition } from "../../apps/api/src/worker/alert-state-machine.js";
import {
  buildLabelSelector,
  buildTenantLogql,
  calculatePromqlStepSeconds,
  escapeLabelValue,
} from "../../apps/api/src/lib/query-builders.js";
import { BoundedLogBuffer } from "../../apps/api/src/streams/ring-buffer.js";
import { isBlockedIp, validateProbeUrl } from "../../apps/api/src/lib/ssrf-guard.js";

test("alert state machine: ok -> pending -> firing -> resolving -> ok with hysteresis", () => {
  const t0 = new Date("2026-12-25T10:00:00Z");
  const t15 = new Date("2026-12-25T10:00:15Z");
  const t35 = new Date("2026-12-25T10:00:35Z");
  const t50 = new Date("2026-12-25T10:00:50Z");
  const t85 = new Date("2026-12-25T10:01:25Z");

  // First breach enters pending (forDuration=30s)
  const s1 = evaluateAlertTransition({
    currentState: "ok",
    pendingSince: null,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 30,
    resolveForDurationSeconds: 30,
    now: t0,
    observedValue: 0.5,
  });
  assert.equal(s1.nextState, "pending");
  assert.equal(s1.effect, "none");

  // Still breaching at +15s stays pending
  const s2 = evaluateAlertTransition({
    currentState: s1.nextState,
    pendingSince: s1.pendingSince,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 30,
    resolveForDurationSeconds: 30,
    now: t15,
    observedValue: 0.4,
  });
  assert.equal(s2.nextState, "pending");

  // Breaching at +35s transitions to firing and opens incident
  const s3 = evaluateAlertTransition({
    currentState: s2.nextState,
    pendingSince: s2.pendingSince,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 30,
    resolveForDurationSeconds: 30,
    now: t35,
    observedValue: 0.3,
  });
  assert.equal(s3.nextState, "firing");
  assert.equal(s3.effect, "open_incident");

  // First healthy sample enters resolving (does not flap!)
  const s4 = evaluateAlertTransition({
    currentState: s3.nextState,
    pendingSince: s3.pendingSince,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 30,
    resolveForDurationSeconds: 30,
    now: t50,
    observedValue: 1.0,
  });
  assert.equal(s4.nextState, "resolving");
  assert.equal(s4.effect, "none");

  // Still healthy past resolveForDuration resolves incident
  const s5 = evaluateAlertTransition({
    currentState: s4.nextState,
    pendingSince: s4.pendingSince,
    healthySince: s4.healthySince,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 30,
    resolveForDurationSeconds: 30,
    now: t85,
    observedValue: 1.0,
  });
  assert.equal(s5.nextState, "ok");
  assert.equal(s5.effect, "resolve_incident");
});

test("alert state machine: freezes on query failure or no_data (never false-resolves)", () => {
  const now = new Date("2026-12-25T10:00:00Z");
  const errRes = evaluateAlertTransition({
    currentState: "firing",
    pendingSince: now,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 0,
    resolveForDurationSeconds: 30,
    now,
    observedValue: null,
    queryFailed: true,
  });
  assert.equal(errRes.nextState, "firing");
  assert.equal(errRes.evalStatus, "eval_error");
  assert.equal(errRes.effect, "none");

  const noDataRes = evaluateAlertTransition({
    currentState: "firing",
    pendingSince: now,
    healthySince: null,
    operator: "lt",
    threshold: 0.8,
    forDurationSeconds: 0,
    resolveForDurationSeconds: 30,
    now,
    observedValue: null,
  });
  assert.equal(noDataRes.nextState, "firing");
  assert.equal(noDataRes.evalStatus, "no_data");
  assert.equal(noDataRes.effect, "none");
});

test("dynamic PromQL step caps points around ~600 across 15m -> 24h", () => {
  assert.equal(calculatePromqlStepSeconds(900), 5);
  assert.equal(calculatePromqlStepSeconds(3600), 6);
  assert.equal(calculatePromqlStepSeconds(21600), 36);
  assert.equal(calculatePromqlStepSeconds(86400), 144);
});

test("tenant query builders escape quotes and enforce workspace_id", () => {
  assert.equal(escapeLabelValue('foo"bar\\baz\n'), 'foo\\"bar\\\\baz');
  assert.throws(() => buildLabelSelector({ "bad-label": "x" }));
  const logql = buildTenantLogql({
    workspaceSlug: "demo",
    service: "api-gateway",
    search: 'error"injection',
  });
  assert.ok(logql.includes('| workspace_id="demo"'));
  assert.ok(logql.includes('| service="api-gateway"'));
  assert.ok(logql.includes('|= "error\\"injection"'));
});

test("BoundedLogBuffer drops oldest lines and reports exact drop count", () => {
  const buf = new BoundedLogBuffer<number>(3);
  buf.push(1);
  buf.push(2);
  buf.push(3);
  buf.push(4);
  buf.push(5);
  const drained = buf.drain();
  assert.deepEqual(drained.items, [3, 4, 5]);
  assert.equal(drained.dropped, 2);
  const drained2 = buf.drain();
  assert.deepEqual(drained2.items, []);
  assert.equal(drained2.dropped, 0);
});

test("SSRF guard blocks loopback, private RFC1918, cloud metadata, and non-http schemes", async () => {
  assert.equal(isBlockedIp("127.0.0.1"), true);
  assert.equal(isBlockedIp("10.0.0.1"), true);
  assert.equal(isBlockedIp("172.16.5.10"), true);
  assert.equal(isBlockedIp("192.168.1.5"), true);
  assert.equal(isBlockedIp("169.254.169.254"), true);
  assert.equal(isBlockedIp("::1"), true);
  assert.equal(isBlockedIp("93.184.216.34"), false);

  assert.equal((await validateProbeUrl("http://169.254.169.254/latest/meta-data")).ok, false);
  assert.equal((await validateProbeUrl("http://localhost:5432")).ok, false);
  assert.equal((await validateProbeUrl("file:///etc/passwd")).ok, false);
  assert.equal((await validateProbeUrl("https://93.184.216.34/health")).ok, true);
});
