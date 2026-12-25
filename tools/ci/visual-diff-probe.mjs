#!/usr/bin/env node
// =============================================================
// Visual-diff-probe (PR-B): разностная проверка оверлеев БЕЗ эталонных PNG.
//
// Цель — класс бага «оверлей пропал / почернел / не рисуется в WebGL»
// (шейдер прошёл node-тесты и исчез в браузере). Не шрифты и не пиксель-
// перфект: SwiftShader ≠ GPU пользователя, кадры сравниваются только
// МЕЖДУ СОБОЙ в одном прогоне — эталонов нет, обновлять нечего.
//
// Сценарий (через настоящий UI, флаги читаются из состояния, не из пикселей):
//   0) boot (bootGame из boot-probe.mjs) → дождаться mirror.canMove;
//   1) anti-black: кадр поля не чёрный и не однотонный;
//   2) зона хода: кадр ON, ещё ON (шум анимаций), админка → чекбокс
//      «Подсветка зоны» OFF (факт: view.zoneHighlight === false) → кадр OFF,
//      затем снова ON → кадр восстановления. Доля изменённых пикселей в ROI
//      вокруг героя должна превышать max(MIN, K × шум);
//   3) hover: мышь на клетку у героя (кадр ON) / мышь вне канваса (два кадра
//      OFF — шум). ROI — квадрат вокруг точки мыши.
//
// Порог шума самокалибруется (два кадра одного состояния), поэтому
// анимации героя/воды не дают ложных срабатываний.
//
// Запуск — ТОЛЬКО workflow_dispatch (.github/workflows/visual-probe.yml):
// не гейт deploy и не каждый PR, пока числа не стабилизируются.
//   node tools/ci/visual-diff-probe.mjs --root /tmp/divos-wasm/wwwroot --path / --label visual
// Опции — как у boot-probe.mjs (--root/--mount-as/--path/--label/--artifacts/--timeout).
// =============================================================

import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';
import {
  attachCollectors, bootGame, ghError, ghNotice, launchWithWebGL, loadPlaywright,
  parseArgs, prepareServeRoot, startStatic, summary,
} from './boot-probe.mjs';

// ---- Пороги (первые значения; уточняются по стабильным dispatch) -------
export const PIX_THR = 12;          // пиксель «изменён», если max|ΔR,ΔG,ΔB| > 12
export const K_NOISE = 4;           // оверлей должен давать ≥ K × шум
export const MIN_ZONE = 0.01;       // ≥ 1% пикселей ROI зоны
export const MIN_HOVER = 0.01;      // ≥ 1% пикселей ROI ховера
export const BLACK_LUM = 10;        // «чёрный» пиксель: яркость < 10
export const MAX_BLACK_FRAC = 0.85; // anti-black: не более 85% чёрного
export const MIN_LUM_STD = 6;       // anti-black: не однотонный кадр
const SETTLE_MS = 4000;             // после boot: glTF героев, первые кадры
const FRAME_MS = 900;               // после смены состояния: несколько кадров SwiftShader
const HOVER_HALF = 60;              // ROI ховера: квадрат 120×120 css px
const ZONE_CELLS = 3;               // ROI зоны: герой ± 3 клетки (проекция)

export const need = (noise, min) => Math.max(min, K_NOISE * noise);

// ---- Пиксельная арифметика в отдельной вкладке (без npm-зависимостей) ----
const ANALYZE = async ({ a, b, roi, thr, diffPng, blackLum }) => {
  const decode = async (b64) => {
    const blob = await (await fetch('data:image/png;base64,' + b64)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
  };
  const A = await decode(a);
  const r = roi || { x: 0, y: 0, w: A.w, h: A.h };
  const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(A.w, Math.ceil(r.x + r.w)), y1 = Math.min(A.h, Math.ceil(r.y + r.h));
  if (!b) {
    // Статистика одного кадра (anti-black).
    let n = 0, dark = 0, sum = 0, sum2 = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const i = (y * A.w + x) * 4;
        const l = 0.2126 * A.data[i] + 0.7152 * A.data[i + 1] + 0.0722 * A.data[i + 2];
        n++; sum += l; sum2 += l * l;
        if (l < blackLum) dark++;
      }
    }
    const mean = sum / Math.max(1, n);
    return { n, mean, std: Math.sqrt(Math.max(0, sum2 / Math.max(1, n) - mean * mean)), darkFrac: dark / Math.max(1, n) };
  }
  const B = await decode(b);
  if (B.w !== A.w || B.h !== A.h) return { error: `размер кадров разный: ${A.w}×${A.h} vs ${B.w}×${B.h}` };
  let total = 0, changed = 0;
  const out = diffPng ? new OffscreenCanvas(A.w, A.h) : null;
  const og = out ? out.getContext('2d') : null;
  const od = og ? og.createImageData(A.w, A.h) : null;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * A.w + x) * 4;
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      total++;
      if (d > thr) {
        changed++;
        if (od) { od.data[i] = 255; od.data[i + 3] = 255; }
      } else if (od) {
        const l = (A.data[i] + A.data[i + 1] + A.data[i + 2]) / 9; // приглушённый фон
        od.data[i] = od.data[i + 1] = od.data[i + 2] = l; od.data[i + 3] = 255;
      }
    }
  }
  let png = null;
  if (og) {
    og.putImageData(od, 0, 0);
    og.strokeStyle = '#00ff66'; og.lineWidth = 2; og.strokeRect(x0, y0, x1 - x0, y1 - y0);
    const blob = await out.convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let k = 0; k < buf.length; k += 0x8000) s += String.fromCharCode(...buf.subarray(k, k + 0x8000));
    png = btoa(s);
  }
  return { total, changed, ratio: changed / Math.max(1, total), png };
};

// ---- Шаги сценария ----------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function canvasRect(page) {
  return page.evaluate(() => {
    const c = document.querySelector('#game') || document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
}

async function frame(page, rect) {
  const buf = await page.screenshot({ clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, type: 'png' });
  return buf.toString('base64');
}

/** Мышь гарантированно вне канваса (центр боковой панели или угол страницы). */
async function mouseAway(page, rect) {
  const p = await page.evaluate(({ rect }) => {
    const side = document.querySelector('aside.dside');
    if (side) {
      const r = side.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (r.width > 0 && (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h)) return { x, y };
    }
    return { x: 2, y: 2 };
  }, { rect });
  await page.mouse.move(p.x, p.y);
  await page.evaluate(() => document.querySelector('#game')?.dispatchEvent(new MouseEvent('mouseleave')));
}

/** Факты зоны/героя из состояния моста (не из пикселей). */
async function readScene(page) {
  return page.evaluate(({ R }) => {
    const d = window.__divos;
    const view = d?.ui?.view;
    const hero = (d?.world?.actors || []).find((a) => a.team === 'player');
    const canvas = document.querySelector('#game');
    if (!view || !hero || !canvas) return { ok: false, why: !view ? 'нет ui.view' : !hero ? 'нет героя (team=player)' : 'нет #game' };
    const pts = [];
    for (const dx of [-R, 0, R]) for (const dy of [-R, 0, R]) pts.push(view.project(hero.x + dx, hero.y + dy));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(cw, Math.max(...xs));
    const y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(ch, Math.max(...ys));
    const r = canvas.getBoundingClientRect();
    // Точка ховера: ближайшая к герою клетка, над которой сверху именно канвас.
    let hover = null;
    for (const [dx, dy] of [[2, 0], [0, 2], [-2, 0], [0, -2], [1, 1], [2, 1], [1, 2], [3, 0], [0, 3]]) {
      const p = view.project(hero.x + dx, hero.y + dy);
      if (p.x < 70 || p.y < 70 || p.x > cw - 70 || p.y > ch - 70) continue;
      if (document.elementFromPoint(r.x + p.x, r.y + p.y) !== canvas) continue;
      hover = { x: p.x, y: p.y, cell: [hero.x + dx, hero.y + dy] };
      break;
    }
    return {
      ok: true,
      canMove: !!d.mirror?.canMove,
      zoneHighlight: view.zoneHighlight !== false,
      hero: { x: hero.x, y: hero.y },
      zoneRoi: { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) },
      hover,
      canvas: { w: cw, h: ch },
    };
  }, { R: ZONE_CELLS });
}

/** Тумблер «Подсветка зоны» через окно админки (god-канал UI). */
async function setZone(page, on) {
  await page.locator('#btnAdmin').click();
  await page.locator('#godPanel.show').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#tuneZoneHighlight').setChecked(on);
  await page.locator('#adminClose').click();
  await page.waitForFunction((want) => (window.__divos?.ui?.view?.zoneHighlight !== false) === want, on, { timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('#godPanel.show'), null, { timeout: 5000 });
}

// ---- Прогон -------------------------------------------------------------
export async function runVisual(o) {
  mkdirSync(o.artifacts, { recursive: true });
  const serverLog = join(o.artifacts, 'http-server.log');
  const serveRoot = prepareServeRoot(o.root, o.mountAs);
  const { chromium } = loadPlaywright();
  const server = await startStatic(serveRoot, serverLog);
  const url = server.base + o.path;
  let launched = null, page = null, sig = null;
  const save = (name, b64) => writeFileSync(join(o.artifacts, name), Buffer.from(b64, 'base64'));
  const rows = [];
  const problems = [];
  try {
    launched = await launchWithWebGL(chromium);
    const context = await launched.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => { try { localStorage.setItem('divosZoneRelay', '0'); } catch { /* */ } });
    page = await context.newPage();
    sig = attachCollectors(page);
    const cmp = await context.newPage(); // вкладка-калькулятор (about:blank)
    const analyze = (args) => cmp.evaluate(ANALYZE, { thr: PIX_THR, blackLum: BLACK_LUM, diffPng: false, ...args });

    const boot = await bootGame(page, url, sig, { timeout: o.timeout });
    await page.waitForFunction(() => window.__divos?.mirror?.canMove === true, null, { timeout: 30000 });
    const rect = await canvasRect(page);
    await mouseAway(page, rect);
    await sleep(SETTLE_MS);

    const scene = await readScene(page);
    if (!scene.ok) throw new Error('сцена не прочитана: ' + scene.why);
    if (!scene.zoneHighlight) problems.push('подсветка зоны выключена до начала сценария');
    if (scene.zoneRoi.w < 40 || scene.zoneRoi.h < 40) problems.push(`ROI зоны вырожден: ${JSON.stringify(scene.zoneRoi)}`);

    // 1) anti-black — весь кадр поля.
    const on1 = await frame(page, rect); save('zone-on-1.png', on1);
    const st = await analyze({ a: on1 });
    rows.push(['anti-black (весь кадр)', `чёрных ${(st.darkFrac * 100).toFixed(1)}%, σ яркости ${st.std.toFixed(1)}, средняя ${st.mean.toFixed(1)}`,
      `≤ ${MAX_BLACK_FRAC * 100}% и σ ≥ ${MIN_LUM_STD}`, st.darkFrac <= MAX_BLACK_FRAC && st.std >= MIN_LUM_STD]);

    // 2) зона хода: ON / ON (шум) / OFF / ON (восстановление).
    await sleep(FRAME_MS);
    const on2 = await frame(page, rect); save('zone-on-2.png', on2);
    await setZone(page, false); await mouseAway(page, rect); await sleep(FRAME_MS);
    const off = await frame(page, rect); save('zone-off.png', off);
    await setZone(page, true); await mouseAway(page, rect); await sleep(FRAME_MS);
    const on3 = await frame(page, rect); save('zone-on-3.png', on3);

    const zr = scene.zoneRoi;
    const zNoise = await analyze({ a: on1, b: on2, roi: zr });
    const zOff = await analyze({ a: on2, b: off, roi: zr, diffPng: true });
    const zBack = await analyze({ a: off, b: on3, roi: zr, diffPng: true });
    const zSame = await analyze({ a: on2, b: on3, roi: zr });
    if (zOff.png) save('diff-zone-off.png', zOff.png);
    if (zBack.png) save('diff-zone-back.png', zBack.png);
    const zNeed = need(zNoise.ratio, MIN_ZONE);
    rows.push(['зона: шум (ON vs ON)', pct(zNoise.ratio), '—', true]);
    rows.push(['зона: ON → OFF', pct(zOff.ratio), `≥ ${pct(zNeed)}`, zOff.ratio >= zNeed]);
    rows.push(['зона: OFF → ON (восстановление)', pct(zBack.ratio), `≥ ${pct(zNeed)}`, zBack.ratio >= zNeed]);
    rows.push(['зона: ON vs ON после цикла', pct(zSame.ratio), 'информативно', true]);

    // 3) hover: ON / OFF / OFF (шум).
    let hNoise = null, hOn = null, hNeed = null;
    if (!scene.hover) {
      problems.push('не нашлось клетки для ховера (у героя всё под DOM/за краем канваса)');
    } else {
      const hr = { x: scene.hover.x - HOVER_HALF, y: scene.hover.y - HOVER_HALF, w: HOVER_HALF * 2, h: HOVER_HALF * 2 };
      await page.mouse.move(rect.x + scene.hover.x, rect.y + scene.hover.y, { steps: 4 });
      await sleep(FRAME_MS);
      const hv = await frame(page, rect); save('hover-on.png', hv);
      await mouseAway(page, rect); await sleep(FRAME_MS);
      const h0 = await frame(page, rect); save('hover-off-1.png', h0);
      await sleep(FRAME_MS);
      const h1 = await frame(page, rect); save('hover-off-2.png', h1);
      hNoise = await analyze({ a: h0, b: h1, roi: hr });
      hOn = await analyze({ a: h0, b: hv, roi: hr, diffPng: true });
      if (hOn.png) save('diff-hover.png', hOn.png);
      hNeed = need(hNoise.ratio, MIN_HOVER);
      rows.push([`hover: шум (OFF vs OFF), клетка ${scene.hover.cell.join(',')}`, pct(hNoise.ratio), '—', true]);
      rows.push(['hover: OFF → ON', pct(hOn.ratio), `≥ ${pct(hNeed)}`, hOn.ratio >= hNeed]);
    }

    for (const [name, val, thr, ok] of rows) if (!ok) problems.push(`${name}: ${val} (нужно ${thr})`);
    if (sig.errors.length) problems.push(`ошибки консоли/сети (${sig.errors.length}):\n` + sig.errors.slice(0, 10).join('\n'));

    const ok = problems.length === 0;
    summary([
      `### Visual-diff-probe \`${o.label}\` ${ok ? '✔' : '✖'}`,
      '',
      `Кадры сравниваются между собой (эталонов нет). Пиксель изменён при max|ΔRGB| > ${PIX_THR}; порог оверлея = max(MIN, ${K_NOISE} × шум).`,
      `WebGL2: ${launched.renderer} · boot ${boot.msToBooted} мс · герой (${scene.hero.x},${scene.hero.y}) · ROI зоны ${Math.round(zr.w)}×${Math.round(zr.h)} px`,
      '',
      '| проверка | значение | порог | |',
      '|---|---|---|---|',
      ...rows.map(([n, v, t, k]) => `| ${n} | ${v} | ${t} | ${k ? '✔' : '✖'} |`),
      '',
      ok ? '' : '```\n' + problems.join('\n').slice(0, 3000) + '\n```',
      `Кадры и diff: артефакт \`${o.artifacts}\``,
      '',
    ].join('\n'));
    const brief = rows.map(([n, v, , k]) => `${n.split(',')[0]}: ${v}${k ? '' : ' ✖'}`).join(' · ');
    if (ok) {
      ghNotice(`Visual-diff ${o.label}`, brief);
      return 0;
    }
    ghError(`Visual-diff ${o.label}`, problems.join('\n') + '\n--- метрики ---\n' + brief);
    writeFileSync(join(o.artifacts, 'console.log'), sig.log.join('\n'));
    return 1;
  } catch (e) {
    ghError(`Visual-diff ${o.label}: ${e.kind || 'error'}`, `${e.message}\n--- хвост консоли ---\n${(sig?.log || []).slice(-25).join('\n')}`);
    try {
      writeFileSync(join(o.artifacts, 'console.log'), (sig?.log || []).join('\n'));
      if (page && !page.isClosed()) await page.screenshot({ path: join(o.artifacts, 'screenshot-fail.png') });
    } catch { /* артефакты по возможности */ }
    return 1;
  } finally {
    if (launched) await launched.browser.close().catch(() => {});
    server.stop();
  }
}

const pct = (r) => (r * 100).toFixed(2) + '%';

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let o;
  try {
    const argv = process.argv.slice(2);
    o = parseArgs(argv);
    if (!argv.includes('--artifacts')) o.artifacts = join(process.env.RUNNER_TEMP || tmpdir(), 'visual-probe', o.label);
  } catch (e) { console.error(e.message); process.exit(2); }
  runVisual(o).then((code) => process.exit(code), (e) => {
    ghError(`Visual-diff ${o.label}: crash`, e.stack || e.message);
    process.exit(1);
  });
}

export { ANALYZE };
