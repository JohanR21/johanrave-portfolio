#!/usr/bin/env node
// npm run audit:browser [-- --shots <dir>] — auditoría de caja negra de dist/ en
// Chrome headless, sin dependencias (protocolo DevTools sobre el WebSocket de Node).
//
// Sirve dist/ en 127.0.0.1 con las cabeceras de _headers (scripts/serve-dist.mjs) y
// recorre cada página en 375 px, 1280 px, forced-colors y prefers-reduced-motion.
// Falla (código 1) ante cualquiera de estos hallazgos:
//   - errores o avisos de consola, excepciones, issues de DevTools (CSP, Trusted Types…);
//   - peticiones fuera del origen local, JavaScript cargado o <script> en el DOM;
//   - cookies, localStorage, sessionStorage, IndexedDB o service workers;
//   - desborde horizontal, contraste por debajo de WCAG AA, controles sin borde
//     visible en forced-colors, animaciones activas o más de un <h1>.
// Antes de declarar "0 violaciones" comprueba que el detector funciona: provoca a
// propósito una violación de CSP y otra de Trusted Types y exige verlas.
//
// Aislamiento de red: --host-resolver-rules hace que Chrome no pueda resolver ningún
// nombre salvo 127.0.0.1, y se desactivan las conexiones de fondo del navegador.
// Variables: CHROME_PATH (binario), TMPDIR (perfil temporal, se borra al terminar).

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from './serve-dist.mjs';

const PAGES = [
  { path: '/', status: 200 },
  { path: '/proyectos/obsidiana-web-blindada/', status: 200 },
  { path: '/esta-ruta-no-existe/', status: 404 },
];

const SCENARIOS = [
  { name: '375px', width: 375, height: 812, mobile: true, media: [] },
  { name: '1280px', width: 1280, height: 800, mobile: false, media: [] },
  { name: '375px forced-colors', width: 375, height: 812, mobile: true, media: [{ name: 'forced-colors', value: 'active' }] },
  { name: '1280px forced-colors', width: 1280, height: 800, mobile: false, media: [{ name: 'forced-colors', value: 'active' }] },
  {
    name: '1280px forced-colors dark',
    width: 1280,
    height: 800,
    mobile: false,
    media: [
      { name: 'forced-colors', value: 'active' },
      { name: 'prefers-color-scheme', value: 'dark' },
    ],
  },
  { name: '1280px reduced-motion', width: 1280, height: 800, mobile: false, media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] },
];

const EXPECTED_CSP = readFileSync(new URL('../dist/_headers', import.meta.url), 'utf8').match(/Content-Security-Policy:\s*(.+)/)?.[1]?.trim();

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const shotsDir = arg('--shots') ? resolve(arg('--shots')) : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

// --- Chrome -------------------------------------------------------------------------------
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const bin of ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser']) {
    try {
      return execFileSync('which', [bin], { encoding: 'utf8' }).trim();
    } catch {
      // siguiente candidato
    }
  }
  throw new Error('no encontré Chrome/Chromium: define CHROME_PATH');
}

async function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'audit-browser-'));
  const proc = spawn(
    findChrome(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-extensions',
      '--disable-sync',
      '--disable-domain-reliability',
      '--disable-client-side-phishing-detection',
      '--disable-breakpad',
      '--metrics-recording-only',
      '--mute-audio',
      '--hide-scrollbars',
      '--disable-features=Translate,OptimizationHints,MediaRouter,AutofillServerCommunication,OptimizationGuideModelDownloading',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error('Chrome no abrió el puerto de depuración');
  await sleep(50);
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  return {
    wsUrl: `ws://127.0.0.1:${port}${path}`,
    close: async () => {
      proc.kill('SIGTERM');
      await sleep(300);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

// --- Cliente CDP mínimo -------------------------------------------------------------------------
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, ko) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', ko, { once: true });
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, ko } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? ko(new Error(`${msg.error.message} ${msg.error.data ?? ''}`)) : ok(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, ko) => {
      const id = nextId++;
      pending.set(id, { ok, ko });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { send, on: (fn) => listeners.add(fn), off: (fn) => listeners.delete(fn), close: () => ws.close() };
}

// Código evaluado en la página: lee estado, contraste y bordes. No modifica nada.
const PROBE = String.raw`(async () => {
  const forced = matchMedia('(forced-colors: active)').matches;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null;
    const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor);
    if (c && c.a > 0) return c; } return parse(getComputedStyle(document.documentElement).backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 }; };
  const blend = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) });

  const contrast = [];
  let minRatio = Infinity;
  if (!forced) {
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el)) continue;
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!hasText) continue;
      const cs = getComputedStyle(el);
      const bg = bgOf(el); const fg = blend(parse(cs.color), bg);
      const l1 = lum(fg), l2 = lum(bg); const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      minRatio = Math.min(minRatio, ratio);
      if (ratio < need) contrast.push(el.tagName.toLowerCase() + '.' + el.className + ' ' + ratio.toFixed(2) + ':1 < ' + need);
    }
  }

  const borders = [];
  if (forced) {
    for (const el of document.querySelectorAll('.btn, .indice-movil, .tabla, .recibo, .evidencia, .version, .estado, .proyecto--diseno')) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (!(parseFloat(cs.borderTopWidth) >= 1 && cs.borderTopStyle !== 'none' && cs.borderTopColor !== cs.backgroundColor)) {
        borders.push(el.tagName.toLowerCase() + '.' + el.className);
      }
    }
  }

  const small = [];
  for (const el of document.querySelectorAll('.btn, .nav a, summary, .indice__lista a, .firma')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height < 24) small.push(el.tagName.toLowerCase() + '.' + el.className + ' ' + Math.round(r.height) + 'px');
  }

  let idb = 0, sw = 0;
  try { idb = (await indexedDB.databases()).length; } catch {}
  try { sw = navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : 0; } catch {}

  return JSON.stringify({
    forced, reduced,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scripts: document.scripts.length,
    h1: document.querySelectorAll('h1').length,
    localStorage: localStorage.length, sessionStorage: sessionStorage.length, idb, sw,
    animations: document.getAnimations().length,
    contrast, minRatio: Number.isFinite(minRatio) ? Number(minRatio.toFixed(2)) : null,
    borders, small,
    height: document.documentElement.scrollHeight,
  });
})()`;

// --- Una página en un escenario -------------------------------------------------------------------
async function visit(cdp, origin, page, scenario) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);

  const url = origin + page.path;
  const problems = [];
  const requests = [];
  let docHeaders = null;
  let docStatus = null;
  let jsBytes = 0;
  const types = new Map();

  const listener = (msg) => {
    if (msg.sessionId !== sessionId) return;
    const p = msg.params;
    switch (msg.method) {
      case 'Runtime.consoleAPICalled':
        if (['error', 'warning', 'assert'].includes(p.type)) problems.push(`consola ${p.type}: ${p.args.map((a) => a.value ?? a.description).join(' ')}`);
        break;
      case 'Runtime.exceptionThrown':
        problems.push(`excepción: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
        break;
      case 'Log.entryAdded': {
        const e = p.entry;
        // El 404 del documento de la página de error es el comportamiento esperado.
        if (page.status === 404 && e.source === 'network' && e.url === url) break;
        if (['error', 'warning'].includes(e.level)) problems.push(`log ${e.level} (${e.source}): ${e.text}${e.url ? ` ${e.url}` : ''}`);
        break;
      }
      case 'Audits.issueAdded':
        problems.push(`issue ${p.issue.code}: ${JSON.stringify(p.issue.details).slice(0, 240)}`);
        break;
      case 'Network.requestWillBeSent':
        requests.push(p.request.url);
        types.set(p.requestId, p.type);
        break;
      case 'Network.responseReceived':
        if (p.type === 'Document' && p.response.url === url) {
          docStatus = p.response.status;
          docHeaders = Object.fromEntries(Object.entries(p.response.headers).map(([k, v]) => [k.toLowerCase(), v]));
        } else if (p.response.status >= 400) {
          problems.push(`HTTP ${p.response.status}: ${p.response.url}`);
        }
        break;
      case 'Network.loadingFinished':
        if (types.get(p.requestId) === 'Script') jsBytes += p.encodedDataLength;
        break;
      case 'Network.loadingFailed':
        problems.push(`fallo de red: ${p.errorText} (${p.type})`);
        break;
    }
  };
  cdp.on(listener);

  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable', 'Network.enable', 'Audits.enable'].map((m) => s(m)));
  await s('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: scenario.height, deviceScaleFactor: 1, mobile: scenario.mobile });
  await s('Emulation.setEmulatedMedia', { features: scenario.media });

  const loaded = new Promise((ok) => {
    const fn = (msg) => {
      if (msg.sessionId === sessionId && msg.method === 'Page.loadEventFired') {
        cdp.off(fn);
        ok();
      }
    };
    cdp.on(fn);
  });
  await s('Page.navigate', { url });
  await Promise.race([loaded, sleep(10_000)]);
  await sleep(400); // los issues de DevTools llegan de forma asíncrona

  const probe = JSON.parse((await s('Runtime.evaluate', { expression: PROBE, awaitPromise: true, returnByValue: true })).result.value);
  const { cookies } = await s('Network.getCookies', { urls: [url] });

  if (docStatus !== page.status) problems.push(`estado HTTP ${docStatus}, se esperaba ${page.status}`);
  if (docHeaders?.['content-security-policy'] !== EXPECTED_CSP) problems.push('el documento no llegó con la CSP de _headers');
  const foreign = requests.filter((r) => !r.startsWith(origin + '/'));
  if (foreign.length) problems.push(`peticiones fuera del origen: ${foreign.join(', ')}`);
  if (jsBytes > 0) problems.push(`${jsBytes} B de JavaScript transferidos`);
  if (probe.scripts > 0) problems.push(`${probe.scripts} <script> en el DOM`);
  if (cookies.length) problems.push(`${cookies.length} cookie(s)`);
  if (probe.localStorage || probe.sessionStorage || probe.idb || probe.sw) problems.push('almacenamiento en el navegador');
  if (probe.overflowX > 0) problems.push(`desborde horizontal de ${probe.overflowX}px`);
  if (probe.h1 !== 1) problems.push(`${probe.h1} elementos <h1>`);
  if (probe.animations > 0) problems.push(`${probe.animations} animaciones activas`);
  if (probe.contrast.length) problems.push(`contraste insuficiente: ${probe.contrast.slice(0, 5).join(' | ')}`);
  if (probe.borders.length) problems.push(`sin borde visible en forced-colors: ${probe.borders.join(', ')}`);
  if (probe.small.length) problems.push(`objetivos táctiles < 24px: ${probe.small.join(', ')}`);
  const wantForced = scenario.media.some((m) => m.name === 'forced-colors');
  const wantReduced = scenario.media.some((m) => m.name === 'prefers-reduced-motion');
  if (probe.forced !== wantForced || probe.reduced !== wantReduced) problems.push('la emulación de medios no se aplicó');

  if (shotsDir) {
    const name = `${scenario.name.replace(/\W+/g, '-')}${page.path.replace(/\W+/g, '-')}`.replace(/-+$/, '');
    // Se agranda el viewport en vez de usar captureBeyondViewport: con forced-colors
    // emulado, esa opción pinta colores sin forzar y la captura no es fiel.
    const height = Math.min(probe.height, 16_000);
    await s('Emulation.setDeviceMetricsOverride', { width: scenario.width, height, deviceScaleFactor: 1, mobile: scenario.mobile });
    await s('Page.bringToFront');
    await sleep(200);
    const { data } = await s('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(data, 'base64'));
  }

  cdp.off(listener);
  await cdp.send('Target.disposeBrowserContext', { browserContextId });
  return { problems, minRatio: probe.minRatio, requests: requests.length };
}

// Control positivo: el detector tiene que ver una violación de CSP y una de Trusted Types.
async function selfTest(cdp, origin) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  const seen = { csp: 0, tt: 0 };
  const listener = (msg) => {
    if (msg.sessionId !== sessionId) return;
    const text = JSON.stringify(msg.params ?? {});
    if (msg.method === 'Audits.issueAdded' && msg.params.issue.code === 'ContentSecurityPolicyIssue') {
      if (/TrustedType/i.test(text)) seen.tt++;
      else seen.csp++;
    }
  };
  cdp.on(listener);
  await Promise.all(['Page.enable', 'Runtime.enable', 'Audits.enable'].map((m) => s(m)));
  await s('Page.navigate', { url: `${origin}/` });
  await sleep(800);
  await s('Runtime.evaluate', {
    expression: `(() => { const st = document.createElement('style'); st.textContent = 'p{color:red}'; document.head.append(st);
      try { document.body.innerHTML = '<b>tt</b>'; } catch {} return true; })()`,
  });
  await sleep(600);
  cdp.off(listener);
  await cdp.send('Target.disposeBrowserContext', { browserContextId });
  return seen;
}

// --- Principal ----------------------------------------------------------------------------------------
const server = await startServer();
const chrome = await launchChrome();
const cdp = await connect(chrome.wsUrl);
const { product } = await cdp.send('Browser.getVersion');
console.log(`${product} · dist/ servido en ${server.url}\n`);

let failed = 0;
try {
  const control = await selfTest(cdp, server.url);
  const controlOk = control.csp > 0 && control.tt > 0;
  console.log(`${controlOk ? 'OK   ' : 'FALLA'} control positivo: el detector ve ${control.csp} violación(es) de CSP y ${control.tt} de Trusted Types provocadas a propósito`);
  if (!controlOk) failed++;

  for (const scenario of SCENARIOS) {
    for (const page of PAGES) {
      const r = await visit(cdp, server.url, page, scenario);
      const label = `${scenario.name.padEnd(26)} ${page.path}`;
      const extra = r.minRatio ? ` · contraste mínimo ${r.minRatio}:1` : '';
      if (r.problems.length) {
        failed++;
        console.log(`FALLA ${label}`);
        for (const p of r.problems) console.log(`        - ${p}`);
      } else {
        console.log(`OK    ${label} · ${r.requests} peticiones locales${extra}`);
      }
    }
  }
} finally {
  cdp.close();
  await chrome.close();
  await server.close();
}

const total = SCENARIOS.length * PAGES.length + 1;
console.log(`\nResultado: ${total - failed} de ${total} sin hallazgos${shotsDir ? ` · capturas en ${shotsDir}` : ''}`);
process.exit(failed ? 1 : 0);
