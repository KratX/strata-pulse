/**
 * Standalone Playwright Chromium FPS benchmark harness for StrataPulse Console (`/app`).
 *
 * Usage (requires Playwright installed in your environment):
 *   pnpm add -D playwright && pnpm exec playwright install chromium
 *   TARGET_URL="https://strata-pulse-mu.vercel.app" pnpm --filter @stratapulse/api exec tsx ../../tests/e2e/fps-benchmark.ts
 *
 * Opens `/login`, enters the live demo workspace, waits for uPlot canvases to mount,
 * and measures real `requestAnimationFrame` deltas over 5 seconds of live rendering.
 */
async function main() {
  const targetUrl = (process.env.TARGET_URL ?? "https://strata-pulse-mu.vercel.app").replace(/\/+$/, "");
  const durationMs = Number(process.env.DURATION_MS ?? 5000);

  let pw: typeof import("playwright");
  try {
    pw = await import("playwright");
  } catch {
    console.error(
      "Playwright is not installed. Run:\n  pnpm add -D playwright && pnpm exec playwright install chromium"
    );
    process.exit(1);
  }

  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    console.log(`Opening ${targetUrl}/login ...`);
    await page.goto(`${targetUrl}/login`, { waitUntil: "networkidle" });

    const demoBtn = page.getByRole("button", { name: /open live demo/i });
    await demoBtn.click();
    await page.waitForURL("**/app**", { timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 15_000 });
    await page.waitForTimeout(1500);

    const stats = await page.evaluate(async (ms: number) => {
      const deltas: number[] = [];
      let last = performance.now();
      const end = last + ms;
      await new Promise<void>((resolve) => {
        function tick(now: number) {
          deltas.push(now - last);
          last = now;
          if (now >= end) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      deltas.sort((a, b) => a - b);
      const totalMs = deltas.reduce((a, b) => a + b, 0);
      const avgFps = totalMs > 0 ? (deltas.length / totalMs) * 1000 : 0;
      const pct = (p: number) => deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * p))] ?? 0;
      return {
        frames: deltas.length,
        avgFps: Number(avgFps.toFixed(1)),
        p50FrameMs: Number(pct(0.5).toFixed(2)),
        p95FrameMs: Number(pct(0.95).toFixed(2)),
        p99FrameMs: Number(pct(0.99).toFixed(2)),
        maxFrameMs: Number((deltas[deltas.length - 1] ?? 0).toFixed(2)),
      };
    }, durationMs);

    console.log(JSON.stringify({ targetUrl, durationMs, ...stats }, null, 2));
  } finally {
    await browser.close();
  }
}

void main();
