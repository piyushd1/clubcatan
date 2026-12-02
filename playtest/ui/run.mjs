/**
 * ClubCatan mobile UI/UX evaluation.
 *
 *   cd playtest/ui && npm install          # once (Playwright + axe)
 *   npm run dev                            # repo root, other terminal: server on :8787
 *   node run.mjs                           # full matrix
 *   node run.mjs --quick                   # 2 devices, short games
 *   node run.mjs --devices pixel-7 --scenarios host-game
 *
 * Scenarios:
 *   first-run      landing, create and join forms
 *   host-game      create a room in the UI, bots join, play a game through taps,
 *                  incl. spectator join, panel tour, network drop, leave
 *   invite-join    open an invite link as a guest, play, then open a second invite
 *   special-build  5-6 player board with Special Building on
 *   perf           throttled cold load (Chromium) + manifest/SW/offline (all)
 *
 * Writes reports/run-<stamp>/: summary.md, findings.json, states.json,
 * gallery.html, review-bundle.md and screenshots/<device>/*.png.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEVICES, QUICK_DEVICES } from './lib/devices.js';
import { DeviceSession, writeJson } from './lib/session.js';
import { firstRun, hostGame, inviteJoin, specialBuild } from './lib/scenarios.js';
import { perfAndPwa } from './lib/perf.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const HTTP = process.env.APP_URL || 'http://127.0.0.1:8787';
const WS = HTTP.replace(/^http/, 'ws');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const QUICK = flag('quick');
const deviceIds = opt('devices', QUICK ? QUICK_DEVICES.join(',') : DEVICES.map((d) => d.id).join(',')).split(',');
const scenarioIds = opt('scenarios', 'first-run,host-game,invite-join,special-build,perf').split(',');
const CONCURRENCY = parseInt(opt('concurrency', '3'), 10);
const devices = DEVICES.filter((d) => deviceIds.includes(d.id));
if (!devices.length) {
  console.error(`No devices matched. Available: ${DEVICES.map((d) => d.id).join(', ')}`);
  process.exit(1);
}

try {
  await fetch(HTTP, { signal: AbortSignal.timeout(3000) });
} catch {
  console.error(`Cannot reach ${HTTP}. From the repo root run: npm run dev`);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = join(ROOT, 'reports', `run-${stamp}`);
mkdirSync(outDir, { recursive: true });
const report = { states: [], findings: [], perf: [], scenarioLog: [] };
const started = Date.now();

console.log(`ClubCatan UI/UX evaluation → ${HTTP}`);
console.log(`devices: ${devices.map((d) => d.id).join(', ')}`);
console.log(`scenarios: ${scenarioIds.join(', ')}`);
console.log(`output → ${outDir}\n`);

// Where the single-device scenarios run.
const pick = (id, fallback) => devices.find((d) => d.id === id) ?? fallback ?? devices[0];
const inviteDevice = pick('iphone-se');
const sbpDevice = pick('pixel-7');

async function runDevice(device) {
  const log = (m) => console.log(m);
  const jobs = [];
  if (scenarioIds.includes('first-run')) jobs.push(['first-run', (s) => firstRun(s)]);
  if (scenarioIds.includes('host-game')) {
    const maxRounds = QUICK ? 4 : device.maxRounds;
    jobs.push(['host-game', (s) => hostGame(s, { serverBase: WS, bots: 3, maxRounds, log })]);
  }
  if (scenarioIds.includes('invite-join') && device === inviteDevice) jobs.push(['invite-join', (s) => inviteJoin(s, { serverBase: WS, log })]);
  if (scenarioIds.includes('special-build') && device === sbpDevice) jobs.push(['special-build', (s) => specialBuild(s, { serverBase: WS, log })]);

  for (const [name, fn] of jobs) {
    const s = new DeviceSession(device, { baseUrl: HTTP, outDir, report, log });
    const t = Date.now();
    console.log(`▶ ${device.id} / ${name}`);
    try {
      await s.open();
      await fn(s);
      report.scenarioLog.push({ device: device.id, scenario: name, ok: true, ms: Date.now() - t });
    } catch (err) {
      const shot = s.page ? await s.evidence(`CRASH-${name}`).catch(() => null) : null;
      s.finding('high', 'scenario-crashed', `${name}: ${String(err?.message || err).split('\n')[0]}`, name, { screenshot: shot });
      report.scenarioLog.push({ device: device.id, scenario: name, ok: false, ms: Date.now() - t, error: String(err?.message || err) });
      console.log(`  ✗ ${name} crashed: ${String(err?.message || err).split('\n')[0]}`);
    } finally {
      await s.close();
    }
    console.log(`  ✓ ${device.id} / ${name} (${((Date.now() - t) / 1000).toFixed(0)}s)`);
  }
}

// Run devices with bounded concurrency.
const queue = [...devices];
await Promise.all(
  Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
    while (queue.length) await runDevice(queue.shift());
  })
);

if (scenarioIds.includes('perf')) {
  for (const id of ['pixel-7', 'iphone-14']) {
    const device = DEVICES.find((d) => d.id === id);
    console.log(`▶ ${id} / perf`);
    try {
      const r = await perfAndPwa(device, { baseUrl: HTTP });
      if (r.offlineCreateShot) {
        mkdirSync(join(outDir, 'screenshots', id), { recursive: true });
        writeFileSync(join(outDir, 'screenshots', id, '99-offline-create-attempt.png'), r.offlineCreateShot);
        r.offlineCreateShot = `screenshots/${id}/99-offline-create-attempt.png`;
        report.states.push({ device: id, state: 'offline-create-attempt', note: 'Tried to create a room while offline', screenshot: r.offlineCreateShot, audit: null });
      }
      report.perf.push(r);
      report.findings.push(...r.findings);
    } catch (err) {
      report.findings.push({ severity: 'medium', rule: 'perf-check-crashed', detail: String(err?.message || err), device: id, state: 'cold-load' });
    }
  }
}

// ---------- aggregate ----------
const SEV = { critical: 0, high: 1, medium: 2, low: 3 };
const byRule = new Map();
for (const f of report.findings) {
  const g = byRule.get(f.rule) ?? { rule: f.rule, severity: f.severity, devices: new Set(), states: new Set(), count: 0, examples: [] };
  if (SEV[f.severity] < SEV[g.severity]) g.severity = f.severity;
  g.devices.add(f.device);
  g.states.add(f.state);
  g.count++;
  if (g.examples.length < 4) g.examples.push({ device: f.device, state: f.state, detail: f.detail, screenshot: f.screenshot });
  byRule.set(f.rule, g);
}
const grouped = [...byRule.values()]
  .map((g) => ({ ...g, devices: [...g.devices], states: [...g.states] }))
  .sort((a, b) => SEV[a.severity] - SEV[b.severity] || b.devices.length - a.devices.length || b.count - a.count);

writeJson(join(outDir, 'findings.json'), { grouped, raw: report.findings });
writeJson(join(outDir, 'states.json'), report.states);
writeJson(join(outDir, 'perf.json'), report.perf);

// ---------- per-device board metrics ----------
const boardRows = devices
  .map((d) => {
    const st = report.states.find((s) => s.device === d.id && s.audit?.board);
    const b = st?.audit?.board;
    const roll = report.states.find((s) => s.device === d.id && s.state === 'turn-roll-mine')?.audit?.primary?.find((p) => p.label.startsWith('Roll'));
    return b
      ? `| ${d.label} | ${b.cssWidth}×${b.cssHeight} | ${Math.round(b.viewportShare * 100)}% | ${b.hexSideCss}px | ${b.vertexTargetDiameterCss}px | ${b.edgeTargetThicknessCss}px | ${b.numberTokenTextPx}px | ${roll ? (roll.inViewportWithoutScroll ? `${Math.round(roll.verticalPosition * 100)}% down${roll.occludedBy ? ', covered' : ''}` : `below fold (+${roll.scrollNeededPx}px)`) : '–'} |`
      : `| ${d.label} | – | – | – | – | – | – | – |`;
  })
  .join('\n');

const perfRows = report.perf
  .map((p) => `| ${p.device} | ${p.throttled ? 'yes' : 'no'} | ${p.metrics.fcpMs ?? '–'} | ${p.metrics.lcpMs || '–'} | ${p.metrics.cls ?? '–'} | ${p.metrics.interactiveMs ?? '–'} | ${p.metrics.totalKB ?? '–'} (JS ${p.metrics.jsKB ?? '–'}) | ${p.pwa.serviceWorkerActive ? '✓' : '✗'} | ${p.pwa.offlineShell ? '✓' : '✗'} |`)
  .join('\n');

const states = [...new Set(report.states.map((s) => s.state))];
const coverage = states
  .map((st) => `| ${st} | ${devices.map((d) => (report.states.some((s) => s.device === d.id && s.state === st) ? '✓' : '')).join(' | ')} |`)
  .join('\n');

const sevCount = (s) => grouped.filter((g) => g.severity === s).length;
const summary = `# Mobile UI/UX evaluation — ${stamp}

App: ${HTTP} · Devices: ${devices.length} · Screens captured: ${report.states.length} · Duration: ${((Date.now() - started) / 60000).toFixed(1)} min

Issues by rule: ${grouped.length} (critical ${sevCount('critical')}, high ${sevCount('high')}, medium ${sevCount('medium')}, low ${sevCount('low')}).
Open [gallery.html](gallery.html) to see every screen side by side. [review-bundle.md](review-bundle.md) is the input for the agent heuristic review.

## Dead ends and broken flows

${grouped.filter((g) => g.severity === 'critical').map((g) => `- **${g.rule}** on ${g.devices.join(', ')} — ${g.examples[0].detail}${g.examples[0].screenshot ? ` ([evidence](${g.examples[0].screenshot}))` : ''}`).join('\n') || '_None._'}

## Issues by rule

| severity | rule | devices | screens | example |
|---|---|---|---|---|
${grouped.map((g) => `| ${g.severity} | ${g.rule} | ${g.devices.length} | ${g.states.length} | ${g.examples[0].detail.replace(/\|/g, '/').slice(0, 160)} |`).join('\n')}

## Board ergonomics per device

| device | board (CSS px) | share of screen | hex side | vertex target | edge target | number text | Roll button |
|---|---|---|---|---|---|---|---|
${boardRows}

Targets below 44 px are hard to hit with a thumb (Apple HIG 44 pt, Material 48 dp, WCAG 2.2 AA minimum 24 px).

## Performance and PWA

| device | throttled | FCP ms | LCP ms | CLS | interactive ms | KB (JS) | service worker | offline shell |
|---|---|---|---|---|---|---|---|---|
${perfRows || '| – | | | | | | | | |'}

## Coverage

| screen | ${devices.map((d) => d.id).join(' | ')} |
|---|${devices.map(() => '---').join('|')}|
${coverage}

## Scenario log

${report.scenarioLog.map((l) => `- ${l.ok ? '✓' : '✗'} ${l.device} / ${l.scenario} (${(l.ms / 1000).toFixed(0)}s)${l.error ? ` — ${l.error.split('\n')[0]}` : ''}`).join('\n')}
`;
writeFileSync(join(outDir, 'summary.md'), summary);

// ---------- gallery ----------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const gallery = `<!doctype html><meta charset="utf-8"><title>ClubCatan UI gallery ${stamp}</title>
<style>body{font:14px system-ui;margin:16px;background:#f4f4ee}h2{margin:24px 0 8px}.row{display:flex;gap:12px;overflow-x:auto;padding-bottom:8px}
figure{margin:0;background:#fff;padding:8px;border-radius:8px;box-shadow:0 1px 3px #0002}img{height:420px;display:block}figcaption{font-size:12px;max-width:260px;margin-top:4px}
.f{color:#9c4323}</style><h1>ClubCatan mobile UI — ${esc(stamp)}</h1>
${states
  .map(
    (st) => `<h2>${esc(st)}</h2><div class="row">${report.states
      .filter((s) => s.state === st)
      .map((s) => {
        const issues = report.findings.filter((f) => f.device === s.device && f.state === st).map((f) => `${f.severity}: ${f.rule}`);
        return `<figure><a href="${esc(s.screenshot)}"><img loading="lazy" src="${esc(s.screenshot)}"></a><figcaption><b>${esc(s.device)}</b>${s.note ? ` — ${esc(s.note)}` : ''}${issues.length ? `<div class="f">${issues.map(esc).join('<br>')}</div>` : ''}</figcaption></figure>`;
      })
      .join('')}</div>`
  )
  .join('\n')}`;
writeFileSync(join(outDir, 'gallery.html'), gallery);

// ---------- agent review bundle ----------
const bundle = `# Review bundle — ${stamp}

Run directory: ${outDir}

Use with the lens prompts in ../../review/lenses/. Each screenshot path below is relative to the run directory.
Audit numbers for every screen are in states.json (same order as below); automated findings in findings.json.

## Screens

${report.states.map((s, i) => `${i + 1}. [${s.device}] **${s.state}** — ${s.screenshot}${s.note ? ` — ${s.note}` : ''}`).join('\n')}

## Automated findings (grouped)

${grouped.map((g) => `- [${g.severity}] ${g.rule} — devices: ${g.devices.join(', ')}; screens: ${g.states.join(', ')}; e.g. ${g.examples[0].detail}`).join('\n')}
`;
writeFileSync(join(outDir, 'review-bundle.md'), bundle);

console.log(`\nDone in ${((Date.now() - started) / 60000).toFixed(1)} min. ${report.states.length} screens, ${grouped.length} issue rules.`);
console.log(`→ ${join(outDir, 'summary.md')}`);
console.log(`→ ${join(outDir, 'gallery.html')}`);
process.exit(0);
