// =============================================================
// DivOS — отладочные отчёты вида (админка): тени (helper фрустума, живой
// отчёт конвейера, просмотрщик карты глубины) и ховер (режим/грань/зажим).
// Вынесено из js/view3d.js (экстракция монолита); подмешивается в
// BoardView.prototype — имена методов и this-контекст прежние.
// Правило AGENTS.md: сложная фича → окно отладки в админке.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { CELL_M, GRAVITY_ZONE_H } from './scale.js';

export const debugReportMethods = {
  /**
   * Отладка теней (админка): helper фрустума + ЖИВОЙ отчёт теневого
   * конвейера (shadowMap/sun/фрустум/карта/счётчики мешей) — по нему
   * видно, где рвётся цепочка.
   */
  setShadowDebug(on) {
    this._shadowDebug = !!on;
    if (this._sunShadowHelper) this._sunShadowHelper.visible = this._shadowDebug;
    this._ensureShadowReport();
    if (this._shadowReportEl) this._shadowReportEl.hidden = !this._shadowDebug;
    if (this._shadowDebug) this._shadowReportEl.textContent = this._shadowReportText();
  },

  _ensureShadowReport() {
    if (this._shadowReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-shadow-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:96px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#ffe9b8;background:rgba(34,22,4,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._shadowReportEl = el;
  },

  /**
   * Отладка ховера (админка): живой отчёт указателя — режим (плоский/
   * рельеф-драпировка/ГРАНЬ), точка и нормаль попадания в грань,
   * диапазон зажима, базис, клетка hover. Правило AGENTS.md: сложная
   * фича → окно отладки в админке.
   */
  setVisibilityDebug(on) {
    this._visibilityDebug = !!on;
    this._ensureVisibilityReport();
    if (this._visibilityReportEl) this._visibilityReportEl.hidden = !this._visibilityDebug;
    if (this._visibilityDebug && this._visibilityReportEl) this._visibilityReportEl.textContent = this._visibilityReportText();
  },

  _ensureVisibilityReport() {
    if (this._visibilityReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-visibility-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:204px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#d4e8ff;background:rgba(8,16,36,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._visibilityReportEl = el;
  },

  _visibilityReportText() {
    const p = this._lastAimPreview || {};
    const g = p.geo || {};
    const who = this.follow;
    const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    return [
      'ВИДИМОСТЬ',
      `ok=${p.ok ? 'да' : 'нет'}  шанс=${Number.isFinite(p.hitChance) && p.hitChance >= 0 ? Math.round(p.hitChance * 100) + '%' : '—'}`,
      `причина=${p.reason || p.aimHint || '—'}  aimZ=${f(p.aimZ)}`,
      `geo=${g.kind || '—'}  (${f(g.x0)},${f(g.y0)},${f(g.z0)}) → (${f(g.x1)},${f(g.y1)},${f(g.z1)}) r=${f(g.r)}`,
      `затенено клеток: ${(p.shade || []).length}`,
      `поза=${who?.crouched ? 'присед' : 'стоя'}  рост=${f(who?.heightM)}  бюджет=${f(who?.moveBudgetM ?? who?.movePerAp)}`,
    ].join('\n');
  },

  /**
   * Отладка гравитационных зон (админка): живой отчёт 3D-полей — сколько
   * зон, сколько пропов внутри и в покое, кто левитирует. Правило
   * AGENTS.md: сложная фича → окно отладки в админке.
   */
  setGravityDebug(on) {
    this._gravityDebug = !!on;
    this._ensureGravityReport();
    if (this._gravityReportEl) this._gravityReportEl.hidden = !this._gravityDebug;
    if (this._gravityDebug && this._gravityReportEl) this._gravityReportEl.textContent = this._gravityReportText();
  },

  _ensureGravityReport() {
    if (this._gravityReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-gravity-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:258px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#e9d4ff;background:rgba(28,10,44,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._gravityReportEl = el;
  },

  _gravityReportText() {
    const w = this.world;
    if (!w) return 'ГРАВИТАЦИЯ: мир не задан';
    const zones = [];
    for (let x = 0; x < w.w; x++) {
      for (let y = 0; y < w.h; y++) {
        const s = this._cellGravityScale?.(x, y) ?? 1;
        if (s !== 1) zones.push({ x, y, s });
      }
    }
    const sys = this._propBodies;
    let props = 0, awake = 0, lifted = 0;
    if (sys) {
      for (const [oid, e] of sys.bodies()) {
        if (e.held || e.flight) continue;
        const b = e.body;
        const offX = (w.w - 1) / 2, offY = (w.h - 1) / 2;
        const s = this._cellGravityScale?.(
          Math.round(b.position.x / CELL_M + offX),
          Math.round(b.position.z / CELL_M + offY),
        ) ?? 1;
        if (s === 1) continue;
        props++;
        if (b.sleepState !== 2) awake++;
        if (b.position.y > 1) lifted++;
      }
    }
    const inv = zones.filter((z) => z.s < 0).length;
    return [
      'ГРАВИТАЦИЯ (3D-зоны)',
      `зон: ${zones.length}  перевёрнутых: ${inv}`,
      `пропов в зоне: ${props}  бодрых: ${awake}  поднялось: ${lifted}`,
      `последний wake: ${this._lastGravityWake ? this._lastGravityWake.n + ' шт' : '—'}`,
      `высота зоны: ${GRAVITY_ZONE_H} м`,
    ].join('\n');
  },

  setHoverDebug(on) {
    this._hoverDebug = !!on;
    this._ensureHoverReport();
    if (this._hoverReportEl) this._hoverReportEl.hidden = !this._hoverDebug;
    if (this._hoverDebug && this._hoverReportEl) this._hoverReportEl.textContent = this._hoverReportText();
  },

  /**
   * Отладка квадов пропов (админка): живой отчёт — какая грань выбрана как
   * верхняя, нормаль грани, углы верхней грани в полевых координатах,
   * высота крыши, позиция тела. Позволяет понять, почему квад «встать на»
   * рисуется на боковой части вместо верхней.
   */
  setPropQuadDebug(on) {
    this._propQuadDebug = !!on;
    this._ensurePropQuadReport();
    if (this._propQuadReportEl) this._propQuadReportEl.hidden = !this._propQuadDebug;
    if (this._propQuadDebug && this._propQuadReportEl) this._propQuadReportEl.textContent = this._propQuadReportText();
  },

  _ensurePropQuadReport() {
    if (this._propQuadReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-prop-quad-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:312px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#ffd4a8;background:rgba(46,26,8,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._propQuadReportEl = el;
  },

  _propQuadReportText() {
    const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    const up = new THREE.Vector3(0, 1, 0);
    const lines = ['КВАДЫ ПРОПОВ'];
    if (!this._propBodies) {
      lines.push('нет реестра тел');
      return lines.join('\n');
    }
    const q = this._propQuads;
    if (!q || !q.size) {
      lines.push('нет зарегистрированных квадов');
      return lines.join('\n');
    }
    let n = 0;
    for (const [oid, quad] of q) {
      const e = this._propBodies?.entryOf(oid);
      if (!e || !e.body) continue;
      n++;
      const b = e.body;
      const tc = this._propTopCorners ? this._propTopCorners(e) : null;
      const bq = b.quaternion;
      const qn = bq ? { x: f(bq.x), y: f(bq.y), z: f(bq.z), w: f(bq.w) } : null;
      lines.push(`prop #${oid}: kind=${e.kind} half=${f(e.half)}`);
      lines.push(`  тело pos=(${f(b.position.x)},${f(b.position.y)},${f(b.position.z)}) quat=(${qn?.x ?? '—'},${qn?.y ?? '—'},${qn?.z ?? '—'},${qn?.w ?? '—'})`);
      lines.push(`  крыша y=${tc ? f(tc.roof) : f(b.position.y + e.half)} isPropTop=${quad.isPropTop ? 'да' : 'нет'}`);
      if (tc) {
        lines.push(`  углы грани: ${tc.corners.map(([x,z]) => `(${f(x)},${f(z)})`).join(' ')}`);
      }
      if (n >= 6) { lines.push(`... и ещё ${q.size - n}`); break; }
    }
    return lines.join('\n');
  },

  _ensureHoverReport() {
    if (this._hoverReportEl || typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'divos-hover-report';
    el.style.cssText = 'position:fixed;left:8px;bottom:150px;z-index:40;font:11px/1.4 ui-monospace,monospace;color:#c8ffd4;background:rgba(6,30,14,.92);padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this._hoverReportEl = el;
  },

  _hoverReportText() {
    const i = this._hoverSurfInfo || {};
    const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    const vec = (v) => (v ? `(${f(v.x)}, ${f(v.y)}, ${f(v.z)})` : '—');
    const lines = [`ХОВЕР: режим=${i.mode || 'нет'}`];
    if (i.point) lines.push(`точка ${vec(i.point)}  нормаль ${vec(i.normal)} (n.y=${f(i.normal?.y)})`);
    if (i.mode === 'грань') {
      lines.push(
        `перепад y: ${i.yMin != null ? f(i.yMin) : '—'}..${i.yMax != null ? f(i.yMax) : '—'} → центр y=${f(i.center?.[1])}`,
      );
    }
    const tri = (m) => (m?.geometry?.index ? m.geometry.index.count / 3 : 0);
    lines.push(`кольцо: ${tri(this._hoverTerrainRing)} трис, диск: ${tri(this._hoverTerrainDisc)} трис`);
    if (i.cell) lines.push(`клетка hover: (${i.cell.x},${i.cell.y})  targeting=${i.targeting ? 'да' : 'нет'}`);
    if (i.tile) lines.push(`тайл клетки: ${i.tile}  на земле: ${i.ground || '—'}`);
    if (i.gray !== undefined) lines.push(`серый (вне зоны/стена): ${i.gray ? 'да' : 'нет'}`);
    if (i.mode === 'ошибка') lines.push(`ОШИБКА КАДРА: ${i.error || '—'}`);
    if (this._hoverLastError && i.mode !== 'ошибка') lines.push(`последняя ошибка: ${this._hoverLastError}`);
    return lines.join('\n');
  },

  /**
   * unpackRGBAToDepth — точная JS-копия канона three r170 (packing.glsl):
   * dot(bytes/255, (255/256)/vec4(1, 256, 65536, 16777216)). Белый фон
   * (255,255,255,255) → 1.0; упакованная глубина близкой поверхности —
   * заметно меньше.
   */
  _unpackDepthRGBA(r8, g8, b8, a8) {
    const s = 255 / 256;
    return (r8 / 255) * s
      + (g8 / 255) * (s / 256)
      + (b8 / 255) * (s / 65536)
      + (a8 / 255) * (1 / 16777216);
  },

  _shadowReportText() {
    const r = this.renderer;
    const s = this.sun;
    if (!r) return 'renderer НЕТ — webgl недоступен';
    let cast = 0, recv = 0, lambert = 0, basic = 0;
    this.scene?.traverse?.((o) => {
      if (!o.isMesh) return;
      if (o.castShadow === true) cast++;
      if (o.receiveShadow === true) recv++;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => m?.isMeshLambertMaterial)) lambert++;
      if (mats.some((m) => m?.isMeshBasicMaterial)) basic++;
    });
    const cam = s?.shadow?.camera;
    const map = s?.shadow?.map;
    const sm = r.shadowMap;
    const lines = [
      'shadowMap: enabled=' + !!sm?.enabled + ' autoUpdate=' + !!sm?.autoUpdate + ' (наш пасс: autoUpdate=false — норма)',
      'тип=' + (sm?.type === THREE.PCFSoftShadowMap ? 'PCFSoft' : String(sm?.type)),
      'sun: castShadow=' + !!s?.castShadow + ' visible=' + !!s?.visible + ' в сцене=' + (s?.parent === this.scene),
      'target в сцене=' + (s ? s.target?.parent === this.scene : '?'),
      'интенсивность=' + (s?.intensity ?? '?'),
      'фрустум: x=' + (cam ? (cam.left + '..' + cam.right) : '?') + ' y=' + (cam ? (cam.bottom + '..' + cam.top) : '?') + ' near/far=' + (cam ? (cam.near + '/' + cam.far) : '?') + (cam && cam.bottom >= cam.top ? ' — ВЫРОЖДЕН (bottom≥top)!' : ''),
      'карта=' + (map ? (map.width + 'x' + map.height) : 'НЕТ') + ' · проход: ' + (this._shadowCustomPass ? 'СВОЙ (запасной)' : 'three (native)') + (this._shadowDepthDone ? ' · свой рендерился' : ''),
    ];
    // Счётчики СВОЕГО пасса: сколько вызовов/треугольников реально ушло в карту.
    if (this._shadowPassInfo) lines.push('пасс: ' + this._shadowPassInfo.calls + ' вызовов / ' + this._shadowPassInfo.tris + ' трис' + (this._shadowPassInfo.tris === 0 ? ' — НИЧЕГО НЕ НАРИСОВАНО!' : ''));
    // Матрицы/фрустум: дегенеративные значения = источник однородной карты.
    if (cam) {
      const p = cam.projectionMatrix?.elements || [];
      const planes = s?.shadow?._frustum?.planes || [];
      const pOk = p.length && p.every((v) => Number.isFinite(v));
      lines.push('проекция: p0=' + (p[0]?.toFixed(4) ?? '?') + ' p5=' + (p[5]?.toFixed(4) ?? '?') + ' p10=' + (p[10]?.toFixed(4) ?? '?') + (pOk ? '' : ' — ДЕГЕНЕРАЦИЯ!'));
      lines.push('фрустум-плоскости: ' + (planes.length ? planes.map((pl) => pl.constant.toFixed(1)).join(',') : '?') + (planes.some((pl) => !Number.isFinite(pl.constant)) ? ' — NaN: вырожденный фрустум!' : ''));
      const fmt3 = (v) => (Number.isFinite(v) ? v.toFixed(2) : '?');
      lines.push('камера тени: ' + (cam.position ? [cam.position.x, cam.position.y, cam.position.z].map(fmt3).join(',') : '?')
        + ' | свет: ' + (s?.position ? [s.position.x, s.position.y, s.position.z].map(fmt3).join(',') : '?'));
    }
    // Угол карты (10,10) — вне геометрии: должен быть белым (=далеко).
    if (map && typeof r.readRenderTargetPixels === 'function') {
      try {
        const b = new Uint8Array(4);
        r.readRenderTargetPixels(map, 10, 10, 1, 1, b);
        lines.push('угол карты (10,10): ' + b.join(',') + ' → ' + this._unpackDepthRGBA(b[0], b[1], b[2], b[3]).toFixed(3));
      } catch (e) { /* недоступно — не критично */ }
    }
    // Статистика карты после СВОЕГО прохода: центр 128², распаковка по
    // канону three (см. _unpackDepthRGBA): силуэт = глубина < 0.995.
    if (map && this._shadowDepthDone && typeof r.readRenderTargetPixels === 'function') {
      try {
        const S = 128;
        const buf = new Uint8Array(S * S * 4);
        r.readRenderTargetPixels(map, (map.width - S) >> 1, (map.height - S) >> 1, S, S, buf);
        let sil = 0, minD = 1, maxD = 0, sum = 0;
        for (let i = 0; i < buf.length; i += 4) {
          const d = this._unpackDepthRGBA(buf[i], buf[i + 1], buf[i + 2], buf[i + 3]);
          if (d < 0.995) { sil++; sum += d; if (d < minD) minD = d; if (d > maxD) maxD = d; }
        }
        let stat = 'центр 128²: силуэтов ' + sil + '/' + (S * S);
        if (sil) {
          stat += ' (ближняя ' + minD.toFixed(3) + ', ср ' + (sum / sil).toFixed(3) + ')';
          // Разброс < 0.005 → в карте одна поверхность (кастеры одной
          // высоты заполнили её целиком) — теней не будет: силуэтов нет.
          if (maxD - minD < 0.005) stat += ' · ОДНОРОДНА — в карте одна поверхность, теней не будет!';
        } else stat += ' — ПУСТО!';
        lines.push(stat);
      } catch (e) { lines.push('статистика недоступна: ' + (e?.message || e)); }
    }
    // Пиксельные пробы карты: фон карты — белый (255,255,255); силуэты
    // кастеров дают значения меньше 255. Все 255 → в карте НЕТ силуэтов.
    if (map && typeof r.readRenderTargetPixels === 'function') {
      try {
        const pts = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]];
        const vals = [];
        for (const [fx, fy] of pts) {
          const b = new Uint8Array(4);
          r.readRenderTargetPixels(map, Math.min(map.width - 1, Math.floor(fx * map.width)), Math.min(map.height - 1, Math.floor(fy * map.height)), 1, 1, b);
          vals.push(b.join(','));
        }
        lines.push('пробы RGBA (центр/±25%): ' + vals.join(' | ') + (vals.every((v) => v === '255,255,255,255') ? ' — ВСЕ БЕЛЫЕ: силуэтов нет!' : ' — силуэты есть'));
      } catch (e) { lines.push('пробы недоступны: ' + (e?.message || e)); }
    } else if (!map) lines.push('пробы: карты ещё нет');
    // Проба героя: ожидаемая глубина (математика камеры тени) vs факт в карте.
    const heroExpect = this._heroProbeExpect();
    if (map && heroExpect != null && cam?.projectionMatrix && typeof r.readRenderTargetPixels === 'function') {
      try {
        const view = this._heroProbePos.clone().applyMatrix4(cam.matrixWorldInverse);
        const clip = view.clone().applyMatrix4(cam.projectionMatrix);
        const u = Math.floor((clip.x / clip.w * 0.5 + 0.5) * map.width);
        const vv = Math.floor((clip.y / clip.w * 0.5 + 0.5) * map.height);
        if (u >= 0 && vv >= 0 && u < map.width && vv < map.height) {
          const b = new Uint8Array(4);
          r.readRenderTargetPixels(map, u, vv, 1, 1, b);
          const fact = this._unpackDepthRGBA(b[0], b[1], b[2], b[3]);
          lines.push('герой: uv=(' + u + ',' + vv + ') ожид d=' + heroExpect.toFixed(3) + ', в карте d=' + fact.toFixed(3)
            + (Math.abs(fact - heroExpect) < 0.02 ? ' — СОВПАДАЕТ (герой в карте!)' : ' — РАСХОЖДЕНИЕ'));
        } else lines.push('герой: uv=(' + u + ',' + vv + ') вне карты');
      } catch (e) { lines.push('проба героя недоступна: ' + (e?.message || e)); }
    }
    // Хвост консоли (ошибки three/шейдеров пишутся в console.error —
    // crash-модуль держит кольцевой буфер и отдаёт через window).
    const cTail = (typeof window !== 'undefined' && window.__divosConsoleTail) || [];
    const errs = cTail.filter((l) => l.includes('[error]') && !l.includes('последний сбой')).slice(-2);
    if (errs.length) lines.push('консоль: ' + errs.join(' || ').slice(0, 380));
    lines.push('просмотр карты (правый нижний угол): чёрный фон=пусто, светлые пятна=силуэты', 'WebGL2=' + !!r.capabilities?.isWebGL2 + ' dpr=' + (this.dpr ?? '?'));
    lines.push('меши: cast=' + cast + ' receive=' + recv + ' Lambert=' + lambert + ' Basic(unlit)=' + basic);
    return lines.join('\n');
  },

  /**
   * Просмотр карты теней (отладка): маленький квадрат в правом нижнем углу
   * canvas — прямая картинка depth-текстуры света (RGBA-packed depth →
   * серые силуэты на чёрном). Scissor+viewport после основного рендера.
   */
  _drawShadowViewer() {
    const r = this.renderer;
    if (!r) return;
    const map = this.sun?.shadow?.map;
    if (!map) return;
    if (!this._shadowViewer || this._shadowViewerTex !== map.texture) {
      this._disposeShadowViewer();
      const quad = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { tDepth: { value: map.texture } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
          // unpackRGBAToDepth — ТОЧНЫЕ константы three r170 (packing.glsl):
          // UnpackFactors4 = (255/256) / vec4(1, 256, 65536, 16777216).
          // Фон (белый) → d≈1 → чёрный; силуэты (близко) → светлые пятна.
          fragmentShader: [
            'varying vec2 vUv;',
            'uniform sampler2D tDepth;',
            'const vec4 UF = (255.0 / 256.0) / vec4(1.0, 256.0, 256.0 * 256.0, 256.0 * 256.0 * 256.0);',
            'void main(){ float d = dot(texture2D(tDepth, vUv).rgba, UF); gl_FragColor = vec4(vec3(clamp(1.0 - d, 0.0, 1.0)), 1.0); }',
          ].join('\n'),
          depthTest: false,
          depthWrite: false,
        }),
      );
      const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const scene = new THREE.Scene();
      scene.add(quad);
      this._shadowViewer = { scene, cam };
      this._shadowViewerTex = map.texture;
    }
    const size = Math.max(120, Math.min(220, Math.round(this.h * 0.22)));
    const x = Math.max(0, Math.round(this.w) - size - 12);
    const y = 12;
    r.autoClear = false;
    r.setScissorTest(true);
    r.setViewport(x, y, size, size);
    r.setScissor(x, y, size, size);
    r.render(this._shadowViewer.scene, this._shadowViewer.cam);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
    r.autoClear = true;
  },

  _disposeShadowViewer() {
    if (!this._shadowViewer) return;
    this._shadowViewer.scene.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => m?.dispose?.());
    });
    this._shadowViewer = null;
    this._shadowViewerTex = null;
  },
};
