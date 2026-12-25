import assert from "node:assert/strict";

const API = process.env.API_URL ?? "http://127.0.0.1:4000";
const LOKI = process.env.LOKI_URL ?? "http://127.0.0.1:3100";

async function main() {
  // 1. Health & Readiness
  const h = await fetch(`${API}/healthz`);
  assert.equal(h.status, 200, "/healthz should return 200");
  const r = await fetch(`${API}/readyz`);
  assert.equal(r.status, 200, "/readyz should return 200 when stack is up");
  const rJson = (await r.json()) as { checks: Record<string, string> };
  assert.equal(rJson.checks.postgres, "up");
  assert.equal(rJson.checks.prometheus, "up");
  assert.equal(rJson.checks.loki, "up");

  // 2. Demo Mode session + CSRF + Origin enforcement
  const demo = await fetch(`${API}/api/auth/demo`, { method: "POST" });
  assert.equal(demo.status, 200, "Demo login should succeed");
  const cookie = demo.headers.get("set-cookie")!.split(";")[0]!;
  const demoBody = (await demo.json()) as { user: { csrfToken: string; role: string } };
  assert.equal(demoBody.user.role, "viewer");

  const noCsrf = await fetch(`${API}/api/auth/logout`, {
    method: "POST",
    headers: { cookie },
  });
  assert.equal(noCsrf.status, 403, "Mutation without CSRF must fail with 403");

  const badOrigin = await fetch(`${API}/api/auth/logout`, {
    method: "POST",
    headers: {
      cookie,
      "X-CSRF-Token": demoBody.user.csrfToken,
      Origin: "https://evil.example",
    },
  });
  assert.equal(badOrigin.status, 403, "Mutation with mismatched Origin must fail with 403");

  // 3. RBAC check: Demo viewer cannot create alert rules
  const forbidden = await fetch(`${API}/api/alert-rules`, {
    method: "POST",
    headers: {
      cookie,
      "Content-Type": "application/json",
      "X-CSRF-Token": demoBody.user.csrfToken,
    },
    body: JSON.stringify({ name: "unauthorized" }),
  });
  assert.equal(forbidden.status, 403, "Viewer role must receive 403 on admin mutation");

  // 4. API endpoints respond cleanly
  const [svcs, lat, thr, logs, pipe] = await Promise.all([
    fetch(`${API}/api/services`, { headers: { cookie } }),
    fetch(`${API}/api/metrics/latency?env=prod&range=15m`, { headers: { cookie } }),
    fetch(`${API}/api/metrics/throughput?env=prod&range=15m`, { headers: { cookie } }),
    fetch(`${API}/api/logs?env=prod&limit=50`, { headers: { cookie } }),
    fetch(`${API}/api/pipeline/health`, { headers: { cookie } }),
  ]);
  assert.equal(svcs.status, 200);
  assert.equal(lat.status, 200);
  assert.equal(thr.status, 200);
  assert.equal(logs.status, 200);
  assert.equal(pipe.status, 200);

  // 5. Loki tenant enforcement + secret redaction check
  const noTenant = await fetch(`${LOKI}/loki/api/v1/labels`);
  assert.equal(noTenant.status, 401, "Loki with auth_enabled=true must reject missing tenant");

  const endNs = BigInt(Date.now()) * 1_000_000n;
  const startNs = endNs - BigInt(60 * 60) * 1_000_000_000n;
  const lokiRes = await fetch(
    `${LOKI}/loki/api/v1/query_range?query=${encodeURIComponent('{service_name="stratapulse-simulator"} | service="auth-service"')}&start=${startNs}&end=${endNs}&limit=200`,
    { headers: { "X-Scope-OrgID": "demo" } }
  );
  assert.equal(lokiRes.status, 200);
  const lokiJson = (await lokiRes.json()) as {
    data?: { result?: Array<{ stream: Record<string, string>; values: Array<[string, string]> }> };
  };
  for (const s of lokiJson.data?.result ?? []) {
    assert.ok(
      !String(s.stream.authorization ?? "").includes("sim_attr_secret"),
      "Raw attribute secret leaked to Loki"
    );
    for (const [, line] of s.values) {
      assert.ok(
        !line.includes("sim_super_secret_token_do_not_persist"),
        "Raw JSON body secret leaked to Loki"
      );
    }
  }

  // 6. SSE single stream delivers initial heartbeat + pipeline
  const ac = new AbortController();
  const sseRes = await fetch(`${API}/api/stream?env=prod&range=15m`, {
    headers: { cookie },
    signal: ac.signal,
  });
  assert.equal(sseRes.status, 200);
  assert.ok(sseRes.headers.get("content-type")?.includes("text/event-stream"));
  assert.equal(sseRes.headers.get("x-accel-buffering"), "no");
  const reader = sseRes.body!.getReader();
  const firstChunk = await reader.read();
  const text = new TextDecoder().decode(firstChunk.value);
  assert.ok(text.includes("event: heartbeat"), "SSE should emit initial heartbeat");
  ac.abort();

  // 7. Logout revokes DB session
  const logout = await fetch(`${API}/api/auth/logout`, {
    method: "POST",
    headers: { cookie, "X-CSRF-Token": demoBody.user.csrfToken },
  });
  assert.equal(logout.status, 200);
  const afterLogout = await fetch(`${API}/api/auth/me`, { headers: { cookie } });
  assert.equal(afterLogout.status, 401, "Session must be invalid immediately after logout");

  console.log("INTEGRATION_TESTS_PASSED (all 7 suites)");
}

main().catch((err) => {
  console.error("INTEGRATION_TEST_FAILED:", err);
  process.exit(1);
});
