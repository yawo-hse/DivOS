#!/usr/bin/env node
// =============================================================
// Boot-probe: опубликованный Blazor WASM в headless Chromium (SwiftShader).
//
// Зачем: xUnit и node-тесты проверяют правила и мету, но НЕ исполняют
// publish-артефакт в браузере. Probe ловит: битый publish (файл-«призрак»,
// пустой/обрезанный модуль), неверный base href, исключение в boot-пути
// моста, рантайм-падения .NET и отсутствие WebGL2.
//
// Контракт (js/bootContract.js, проводка в bridge.js):
//   window.__DIVOS_BOOTED     — первый успешный снапшот ядра;
//   window.__DIVOS_META_OK    — мета зеркала потреблена, tiles не пусты;
//   window.__DIVOS_META_TILES — сверяется с test/fixtures/golden-meta.json.
//
// Использование:
//   node tools/ci/boot-probe.mjs --root /tmp/divos-wasm/wwwroot --path / --label ci-root
//   node tools/ci/boot-probe.mjs --root "$GITHUB_WORKSPACE" --mount-as DivOS \
//        --path /DivOS/csharp/ --label pages-prod
// Опции:
//   --root DIR        каталог статики (python3 -m http.server -d DIR)
//   --mount-as NAME   отдать DIR как /NAME/ (симлинк во временном корне) —
//                     для дерева Pages, где сайт живёт под /DivOS/
//   --path P          путь страницы (тот же, что увидит пользователь)
//   --label L         имя сценария (summary/артефакты)
//   --size-dir DIR    что мерить в телеметрии (по умолчанию root+path)
//   --golden FILE     golden-мета (по умолчанию test/fixtures/golden-meta.json)
//   --artifacts DIR   куда класть screenshot/console/html при падении
//   --timeout MS      ожидание __DIVOS_BOOTED (по умолчанию 90000)
//   --no-retry        без повтора при таймауте
//
// Playwright — ТОЛЬКО CI-зависимость (tools/ci/package.json), ставится вне
// дерева сайта: DIVOS_CI_TOOLS=<каталог с node_modules>. Игра его не грузит.
// Перф-телеметрия (fps rAF, время до boot, размер publish) — в
// GITHUB_STEP_SUMMARY, информативно, НЕ гейт.
// =============================================================

import { spawn } from 'child_process';
import { createRequire } from 'module';
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  statSync, symlinkSync, writeFileSync, openSync,
} from 'fs';
import { createServer } from 'net';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

// ---- Флаги WebGL ------------------------------------------------
// Основной набор + запасной. --enable-unsafe-swiftshader обязателен в свежем
// Chromium: без него программный WebGL-фолбэк отключён.
export const GL_FLAG_SETS = [
  ['--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
];

// ---- Шум консоли (не ошибки игры) — явно ---------------------
export const CONSOLE_NOISE = [
  /favicon/i,
  /devtools/i,
  /source ?map/i,
  /\.map\b/i,
  /DevTools listening/i,
];
// Шум сети: ответы ≥400 по этим URL не считаются.
export const NET_NOISE = [/favicon/i, /\.map(\?|$)/i];
// Dev-only ретранслятор зоны (js/zoneDebug.js → tools/zone-debug-relay.mjs)
// включается сам на hostname 127.0.0.1/localhost — у probe хост именно такой,
// на Pages его нет. Выключаем штатным переключателем игры (localStorage
// divosZoneRelay = '0'), а не прячем «connection refused» в шум.
export const DEV_RELAY_OFF = { key: 'divosZoneRelay', value: '0' };

// ---- Denylist: признаки отказа — падаем сразу, без retry ------
export const DENY = [
  /Не удалось загрузить Blazor/i,
  /Uncaught/i,
  /Unhandled exception/i,
  /\bcrit:/i,
  /\[DivOS crash\]/,
  /DivOS bridge bootstrap/i,
  /DivOS state:/i,
  /Не удалось запустить игру/i,
  /dotnet[^\n]*(fail|abort|error)/i,
  /\bAborted\b|abort\(/i,
  /out of memory/i,
  /RuntimeError/i,
];

export const isNoise = (text) => CONSOLE_NOISE.some((re) => re.test(text));
export const isDenied = (text) => DENY.some((re) => re.test(text));

// ---- Аргументы ---------------------------------------------------
export function parseArgs(argv) {
  const o = {
    root: null, mountAs: null, path: '/', label: 'probe', sizeDir: null,
    golden: join(REPO, 'test/fixtures/golden-meta.json'),
    artifacts: null, timeout: 90000, retry: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === '--root') o.root = resolve(v());
    else if (a === '--mount-as') o.mountAs = v();
    else if (a === '--path') o.path = v();
    else if (a === '--label') o.label = v();
    else if (a === '--size-dir') o.sizeDir = resolve(v());
    else if (a === '--golden') o.golden = resolve(v());
    else if (a === '--artifacts') o.artifacts = resolve(v());
    else if (a === '--timeout') o.timeout = Number(v());
    else if (a === '--no-retry') o.retry = false;
    else throw new Error(`boot-probe: неизвестный аргумент ${a}`);
  }
  if (!o.root) throw new Error('boot-probe: нужен --root');
  if (!o.path.startsWith('/')) o.path = '/' + o.path;
  if (!o.artifacts) {
    const base = process.env.RUNNER_TEMP || tmpdir();
    o.artifacts = join(base, 'boot-probe', o.label);
  }
  return o;
}

// ---- Playwright (CI-зависимость вне дерева сайта) ---------------
export function loadPlaywright() {
  const tried = [];
  for (const dir of [process.env.DIVOS_CI_TOOLS, HERE].filter(Boolean)) {
    try {
      return createRequire(join(resolve(dir), 'package.json'))('playwright');
    } catch (e) { tried.push(`${dir}: ${e.code || e.message}`); }
  }
  throw new Error('playwright не найден (npm ci в tools/ci или DIVOS_CI_TOOLS). ' + tried.join('; '));
}

// ---- Статика: python3 http.server (+ MIME для wasm/mjs) ----------
async function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.unref();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  });
}

const PY_SERVER = `
import http.server, sys, functools
H = http.server.SimpleHTTPRequestHandler
H.extensions_map.update({'.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.dat': 'application/octet-stream'})
port, root = int(sys.argv[1]), sys.argv[2]
http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(H, directory=root)).serve_forever()
`;

export async function startStatic(root, logFile) {
  const port = await freePort();
  const fd = openSync(logFile, 'a');
  const proc = spawn('python3', ['-c', PY_SERVER, String(port), root], { stdio: ['ignore', fd, fd] });
  const base = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`http.server завершился (код ${proc.exitCode}), лог: ${logFile}`);
    try { const r = await fetch(base + '/'); await r.arrayBuffer(); break; } catch { /* ещё стартует */ }
    if (Date.now() - t0 > 15000) { proc.kill(); throw new Error('http.server не поднялся за 15 с'); }
    await new Promise((r) => setTimeout(r, 150));
  }
  return { base, port, stop: () => { try { proc.kill(); } catch { /* уже */ } } };
}

export function prepareServeRoot(root, mountAs) {
  if (!mountAs) return root;
  const tmp = mkdtempSync(join(tmpdir(), 'divos-probe-'));
  symlinkSync(root, join(tmp, mountAs), 'dir');
  return tmp;
}

// ---- Размер дерева (телеметрия) ----------------------------------
export function treeSize(dir) {
  let bytes = 0, files = 0, framework = 0;
  const walk = (d, inFw) => {
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p, inFw || e.name === '_framework');
      else if (e.isFile()) {
        const sz = statSync(p).size;
        bytes += sz; files++;
        if (inFw) framework += sz;
      }
    }
  };
  walk(dir, false);
  return { bytes, files, framework };
}

const mb = (b) => (b / (1024 * 1024)).toFixed(1) + ' МБ';

// ---- WebGL2 ------------------------------------------------------
async function probeWebGL(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return { ok: false };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return { ok: true, renderer: String(renderer) };
    });
  } finally { await page.close(); }
}

/** Chromium с работающим WebGL2 (основные флаги → запасные). */
export async function launchWithWebGL(chromium) {
  const notes = [];
  for (let i = 0; i < GL_FLAG_SETS.length; i++) {
    const args = GL_FLAG_SETS[i];
    const browser = await chromium.launch({ headless: true, args });
    const gl = await probeWebGL(browser).catch((e) => ({ ok: false, err: e.message }));
    if (gl.ok) return { browser, args, renderer: gl.renderer, flagSet: i === 0 ? 'основной' : 'запасной' };
    notes.push(`[${args.join(' ')}] → ${gl.err || 'getContext("webgl2") = null'}`);
    await browser.close();
  }
  const err = new Error('WebGL2 недоступен в headless Chromium (SwiftShader): ' + notes.join('; '));
  err.kind = 'webgl';
  throw err;
}

// ---- Сбор сигналов страницы --------------------------------------
export function attachCollectors(page) {
  const log = [];       // всё подряд (для артефакта)
  const errors = [];    // console.error / pageerror / сеть ≥400, без шума
  const denied = [];    // denylist — отказ, падать сразу
  const t0 = Date.now();
  const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(2)}s`;
  const add = (kind, text, isError) => {
    const line = `${stamp()} [${kind}] ${text}`;
    log.push(line);
    if (!isError || isNoise(text)) return;
    errors.push(line);
    if (isDenied(text)) denied.push(line);
  };
  page.on('console', (m) => {
    const t = m.type();
    add(t, m.text(), t === 'error');
    // Не-error с явным признаком отказа (например, «crit:» в warn) — тоже отказ.
    if (t !== 'error' && isDenied(m.text()) && !isNoise(m.text())) denied.push(`${stamp()} [${t}] ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    const line = `${stamp()} [pageerror] ${e.message}\n${e.stack || ''}`;
    log.push(line); errors.push(line); denied.push(line); // uncaught = отказ
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (NET_NOISE.some((re) => re.test(u)) || u.startsWith('data:')) return;
    add('requestfailed', `${u} — ${r.failure()?.errorText || '?'}`, true);
  });
  page.on('response', (r) => {
    const s = r.status();
    if (s < 400) return;
    const u = r.url();
    if (NET_NOISE.some((re) => re.test(u))) return;
    add('http', `${s} ${u}`, true);
  });
  return { log, errors, denied };
}

class ProbeError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

/** Ждать предикат в странице; рвать сразу при отказе (denylist / панель ошибки). */
async function waitInPage(page, sig, fn, deadline, what) {
  for (;;) {
    if (sig.denied.length) throw new ProbeError('denied', `отказ во время «${what}»: ${sig.denied[0].slice(0, 600)}`);
    const st = await page.evaluate(fn).catch((e) => ({ evalError: e.message }));
    if (st && st.evalError) {
      // Навигация (автовосстановление index.html перезагружает страницу) — повторить.
      if (!/context was destroyed|navigation/i.test(st.evalError)) throw new ProbeError('error', `evaluate: ${st.evalError}`);
    } else if (st && st.errorUi) {
      throw new ProbeError('denied', `показана панель ошибки Blazor во время «${what}»: ${String(st.errorText || '').slice(0, 600)}`);
    } else if (st && st.ok) {
      return st;
    }
    if (Date.now() > deadline) throw new ProbeError('timeout', `таймаут: «${what}»`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const errorUiProbe = `
  const ui = document.getElementById('blazor-error-ui');
  const errorUi = !!ui && getComputedStyle(ui).display !== 'none';
  const errorText = errorUi ? ui.innerText : '';
`;

/**
 * Довести игру до первого снапшота: стартовый экран → «Новая игра» →
 * первая карточка класса → __DIVOS_BOOTED. Переиспользуется visual-probe.
 */
export async function bootGame(page, url, sig, { timeout = 90000 } = {}) {
  const tGoto = Date.now();
  const deadline = tGoto + timeout;
  await page.goto(url, { waitUntil: 'load', timeout });
  // 1) WASM поднялся и отрисовал стартовый экран.
  await waitInPage(page, sig, new Function(`${errorUiProbe}
    const btn = [...document.querySelectorAll('button.ds-btn')].find((b) => b.textContent.trim() === 'Новая игра');
    return { ok: !!btn && !errorUi, errorUi, errorText };`), deadline, 'стартовый экран (WASM)');
  const tStart = Date.now();
  await page.getByRole('button', { name: 'Новая игра', exact: true }).click();
  // 2) Выбор класса.
  await waitInPage(page, sig, new Function(`${errorUiProbe}
    return { ok: !!document.querySelector('.ds-class-card') && !errorUi, errorUi, errorText };`), deadline, 'экран выбора класса');
  await page.locator('.ds-class-card').first().click();
  // 3) Первый снапшот ядра применён мостом.
  const st = await waitInPage(page, sig, new Function(`${errorUiProbe}
    const bad = document.querySelector('.ds-class-select .bad');
    if (bad) return { errorUi: true, errorText: bad.textContent };
    return { ok: window.__DIVOS_BOOTED === true, errorUi, errorText };`), deadline, 'window.__DIVOS_BOOTED (первый снапшот)');
  const tBoot = Date.now();
  return {
    ...st,
    msToStartScreen: tStart - tGoto,
    msToBooted: tBoot - tGoto,
  };
}

/** Факты после boot: мета, canvas. */
export async function readBootFacts(page) {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll('canvas')];
    let best = null;
    for (const c of canvases) {
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (!best || area > best.area) best = { c, area, cw: Math.round(r.width), ch: Math.round(r.height), w: c.width, h: c.height };
    }
    let gl2 = null;
    if (best) { try { gl2 = !!best.c.getContext('webgl2'); } catch { gl2 = false; } }
    return {
      metaOk: window.__DIVOS_META_OK,
      metaTiles: window.__DIVOS_META_TILES,
      bootMs: window.__DIVOS_BOOT_MS ?? null,
      canvasCount: canvases.length,
      canvas: best ? { cssW: best.cw, cssH: best.ch, w: best.w, h: best.h, webgl2: gl2 } : null,
    };
  });
}

/** PR-C: rAF за ~2 с → fps (SwiftShader, CPU раннера — информативно). */
export async function measureFps(page, ms = 2000) {
  return page.evaluate((dur) => new Promise((res) => {
    let n = 0;
    const t0 = performance.now();
    const f = () => {
      n++;
      const dt = performance.now() - t0;
      if (dt < dur) requestAnimationFrame(f);
      else res({ frames: n, ms: Math.round(dt), fps: +(n * 1000 / dt).toFixed(1) });
    };
    requestAnimationFrame(f);
  }), ms);
}

// ---- GitHub-вывод ------------------------------------------------
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export function ghError(title, body) {
  console.error(`::error title=${esc(title).replace(/[:,]/g, ' ')}::${esc(String(body).slice(0, 3500))}`);
}
export function ghNotice(title, body) {
  console.log(`::notice title=${esc(title).replace(/[:,]/g, ' ')}::${esc(String(body).slice(0, 3500))}`);
}
export function summary(md) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) { try { appendFileSync(f, md + '\n'); } catch { /* нет summary — не важно */ } }
  console.log(md);
}

async function dumpArtifacts(page, sig, dir, suffix, serverLog, extra) {
  try {
    mkdirSync(dir, { recursive: true });
    const lines = [...sig.log, '', '--- errors ---', ...sig.errors, '', '--- denied ---', ...sig.denied];
    if (extra) lines.push('', '--- probe ---', extra);
    if (serverLog && existsSync(serverLog)) {
      const tail = readFileSync(serverLog, 'utf8').split('\n').slice(-200).join('\n');
      lines.push('', '--- http.server (хвост) ---', tail);
    }
    writeFileSync(join(dir, `console${suffix}.log`), lines.join('\n'));
    if (page && !page.isClosed()) {
      await page.screenshot({ path: join(dir, `screenshot${suffix}.png`), fullPage: false }).catch(() => {});
      writeFileSync(join(dir, `page${suffix}.html`), await page.content().catch((e) => `<!-- ${e.message} -->`));
    }
  } catch (e) { console.error('boot-probe: не удалось сохранить артефакты:', e.message); }
}

// ---- Один прогон -------------------------------------------------
async function attempt(o, ctx, n) {
  const { browser, url, serverLog } = ctx;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await context.addInitScript(({ key, value }) => {
    try { localStorage.setItem(key, value); } catch { /* нет storage — relay и так выключен */ }
  }, DEV_RELAY_OFF);
  const page = await context.newPage();
  const sig = attachCollectors(page);
  try {
    const boot = await bootGame(page, url, sig, { timeout: o.timeout });
    // Окно стабилизации = замер fps: ошибки первых кадров рендера тоже ловим.
    const perf = await measureFps(page, 2000);
    const facts = await readBootFacts(page);
    const problems = [];
    if (facts.metaOk !== true) problems.push(`__DIVOS_META_OK = ${facts.metaOk} (мета зеркала не потреблена или tiles пусты)`);
    if (facts.metaTiles !== ctx.goldenTiles) problems.push(`mirror.tiles: ${facts.metaTiles} ключей, golden-meta: ${ctx.goldenTiles}`);
    if (!facts.canvas) problems.push('canvas не найден');
    else if (!(facts.canvas.cssW > 0 && facts.canvas.cssH > 0 && facts.canvas.w > 0 && facts.canvas.h > 0)) {
      problems.push(`canvas нулевого размера: css ${facts.canvas.cssW}×${facts.canvas.cssH}, buffer ${facts.canvas.w}×${facts.canvas.h}`);
    }
    if (sig.errors.length) problems.push(`ошибки консоли/сети (${sig.errors.length}):\n` + sig.errors.slice(0, 15).join('\n'));
    if (problems.length) throw new ProbeError(sig.denied.length ? 'denied' : 'error', problems.join('\n'));
    await context.close();
    return { ok: true, boot, perf, facts };
  } catch (e) {
    const err = e instanceof ProbeError ? e : new ProbeError('error', e.message);
    // Retry допустим ТОЛЬКО для чистого таймаута: ни ошибок, ни отказов.
    err.clean = err.kind === 'timeout' && !sig.errors.length && !sig.denied.length;
    await dumpArtifacts(page, sig, o.artifacts, `-try${n}`, serverLog, `${err.kind}: ${err.message}`);
    err.logTail = sig.log.slice(-25).join('\n');
    await context.close().catch(() => {});
    throw err;
  }
}

export async function runProbe(o) {
  const golden = JSON.parse(readFileSync(o.golden, 'utf8'));
  const goldenTiles = Object.keys(golden.tiles || {}).length;
  mkdirSync(o.artifacts, { recursive: true });
  const serverLog = join(o.artifacts, 'http-server.log');
  const serveRoot = prepareServeRoot(o.root, o.mountAs);
  const sizeDir = o.sizeDir || join(serveRoot, o.path);
  const size = treeSize(sizeDir);
  const { chromium } = loadPlaywright();
  const server = await startStatic(serveRoot, serverLog);
  const url = server.base + o.path;
  let launched = null;
  const t0 = Date.now();
  try {
    launched = await launchWithWebGL(chromium);
    console.log(`boot-probe [${o.label}]: ${url} · WebGL2: ${launched.renderer} (${launched.flagSet} набор флагов)`);
    const ctx = { browser: launched.browser, url, serverLog, goldenTiles };
    let res, tries = 1;
    try {
      res = await attempt(o, ctx, 1);
    } catch (e) {
      if (!(o.retry && e.clean)) throw e;
      console.log(`::warning title=Boot-probe ${o.label}::Чистый таймаут boot без ошибок — один повтор`);
      tries = 2;
      res = await attempt(o, ctx, 2);
    }
    summary([
      `### Boot-probe \`${o.label}\` ✔`,
      '',
      '| метрика | значение |',
      '|---|---|',
      `| URL | \`${o.path}\` (корень: \`${o.mountAs ? `${o.root} как /${o.mountAs}/` : o.root}\`) |`,
      `| WebGL2 | ${launched.renderer} · флаги: ${launched.flagSet} |`,
      `| до стартового экрана (WASM готов) | ${res.boot.msToStartScreen} мс |`,
      `| до \`__DIVOS_BOOTED\` (первый снапшот) | ${res.boot.msToBooted} мс (performance.now: ${res.facts.bootMs ?? '—'} мс) |`,
      `| mirror.tiles | ${res.facts.metaTiles} (golden: ${goldenTiles}) |`,
      `| canvas | ${res.facts.canvas.cssW}×${res.facts.canvas.cssH} css, buffer ${res.facts.canvas.w}×${res.facts.canvas.h}, webgl2: ${res.facts.canvas.webgl2} |`,
      `| fps (rAF ${res.perf.ms} мс, SwiftShader) | ${res.perf.fps} — информативно, не гейт |`,
      `| publish-дерево | ${mb(size.bytes)}, файлов: ${size.files}; _framework: ${mb(size.framework)} |`,
      `| попыток | ${tries} · всего ${((Date.now() - t0) / 1000).toFixed(1)} с |`,
      '',
    ].join('\n'));
    // Компактная телеметрия ещё и аннотацией: её видно в UI рана и через
    // API (check-runs/annotations), даже когда логи/summary недоступны.
    ghNotice(`Boot-probe ${o.label} telemetry`, [
      `до старт-экрана ${res.boot.msToStartScreen} мс`,
      `до BOOTED ${res.boot.msToBooted} мс`,
      `fps ${res.perf.fps} (SwiftShader)`,
      `tiles ${res.facts.metaTiles}/${goldenTiles}`,
      `publish ${mb(size.bytes)} (_framework ${mb(size.framework)}, файлов ${size.files})`,
      `попыток ${tries}`,
    ].join(' · '));
    return 0;
  } catch (e) {
    const title = `Boot-probe ${o.label}: ${e.kind || 'error'}`;
    ghError(title, `${e.message}\n--- хвост консоли ---\n${e.logTail || ''}\nАртефакты: ${o.artifacts}`);
    summary([`### Boot-probe \`${o.label}\` ✖`, '', '```', String(e.message).slice(0, 3000), '```', '',
      `Артефакты (screenshot, console, html): \`${o.artifacts}\``, ''].join('\n'));
    return 1;
  } finally {
    if (launched) await launched.browser.close().catch(() => {});
    server.stop();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  runProbe(o).then((code) => process.exit(code), (e) => {
    ghError(`Boot-probe ${o.label}: crash`, e.stack || e.message);
    process.exit(1);
  });
}
