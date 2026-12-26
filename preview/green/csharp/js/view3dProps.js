// =============================================================
// DivOS — BoardView: пропы: меши объектов, живые тела, полоски HP.
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { TILES } from './config.js';
import { CELL_M, CRATE_MESH_BEVEL_M, FLOOR_TOP_M, GRAVITY_ZONE_H, TILE_TOPS } from './scale.js';
import { isMovableProp, isSceneObject } from './props.js';
import { PropBodySystem } from './propBodies.js';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-163';

export const propMethods = {
  /** Множитель g клетки (1 = норма). Поле gravity живёт turns > 0;
   *  ищется в НАБОРЕ полей (вода + гравитация вместе). */
  _cellGravityScale(x, y) {
    const cell = this.world?.get(x, y);
    const fields = cell?.fields || (cell?.field ? [cell.field] : null);
    if (!fields) return 1;
    for (const f of fields) {
      if (f.el === 'gravity' && f.turns > 0 && f.gravityScale != null && f.gravityScale !== 0) return f.gravityScale;
    }
    return 1;
  },

  /**
   * Вектор g в метрах (мировая Y вверх) под телом пропа. Зона — 3D-ОБЪЁМ:
   * по XZ — клетки поля, по Y — столб GRAVITY_ZONE_H над поверхностью;
   * выше потолка зоны g обычная (проп, вылетевший вверх, тормозится и
   * падает обратно — «парит у потолка», а не улетает в небо).
   */
  _gravityVectorAt(mx, mz, my) {
    const w = this.world;
    if (!w) return { x: 0, y: -9.82, z: 0 };
    const offX = (w.w - 1) / 2, offY = (w.h - 1) / 2;
    const fx = mx / CELL_M + offX, fy = mz / CELL_M + offY;
    // Клетка = round (тело у центра дрейфует на ~1e-5; floor резал клетку).
    const scale = this._cellGravityScale(Math.round(fx), Math.round(fy));
    if (scale !== 1) {
      const groundY = this._propFootY(fx, fy);
      if (my != null && my > groundY + GRAVITY_ZONE_H) {
        return { x: 0, y: -9.82, z: 0 }; // выше потолка зоны — обычная g
      }
    }
    return { x: 0, y: -9.82 * scale, z: 0 };
  },

  /** Верх сглаженного грунта под проп (паритет heightfield физики). */
  _propFootY(x, y) {
    const g = getSmoothGrid(this.world);
    const sy = g ? renderedSurfaceY(g, x, y) : null;
    if (sy != null) return sy;
    return FLOOR_TOP_M + (this.world?.get(x, y)?.elevM || 0);
  },

  // Плавный плавучий ящик: rounded-rect + chamfer через ExtrudeGeometry.
  // ExtrudeGeometry выдавливает вдоль Z — вращаем, чтобы высота шла вдоль Y.
  _makeCrateGeometry(w, h, d, bevel = 0.05) {
    const shape = new THREE.Shape();
    const x = -w / 2, y = -d / 2;
    const r = Math.min(bevel, w / 2, d / 2);
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + d - r);
    shape.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
    shape.lineTo(x + r, y + d);
    shape.quadraticCurveTo(x, y + d, x, y + d - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1,
    });
    geo.translate(0, 0, -h / 2);
    geo.rotateX(-Math.PI / 2); // высота (бывший Z) → Y
    geo.translate(0, h / 2, 0); // донашиваем до низа в y=0
    geo.computeVertexNormals();
    return geo;
  },

  _objectMeshKey(cell, x, y) {
    // Машина состояний (этап 2): разрез меняет геометрию — ключ с :cut.
    if (isMovableProp(cell) && cell.oid != null) return `oid:${cell.oid}${cell.cut ? ':cut' : ''}`;
    return `${x},${y}${cell.cut ? ':cut' : ''}`;
  },

  /** Меш объекта на клетке (для тестов и отладки). */
  objectMeshAt(x, y) {
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.cellX === x && mesh.userData.cellY === y) return mesh;
    }
    return this._objMeshes.get(`${x},${y}`) || null;
  },

  /**
   * Толчок ящика/бочки (телекинез, взрыв — логическая клетка уже обновлена
   * ядром). Постоянное тело пропа получает баллистическую скорость из ЖИВОЙ
   * позы (никаких переигровок: фикс «телепорта» при повторном толчке).
   * cannon-es недоступен/упал — фолбэк на плоский PropSlide.
   */
  /**
   * Команда пуша ИЗ ЯДРА (state.propCmds → мост): запустить тело пропа в
   * полёт. Полная отвязка: клетка ядра уже ПУСТА («проп в воздухе»), герой/
   * враги могут занять старт; посадку якорит осадка (RelocateSettle). Никаких
   * дифф-догадок и гвардов — ядро единственный источник команд (фикс
   * «невидимой бочки» и съеденных толчков; pushTo перезапускает параболу из
   * живой позы — толчок в полёте легитимен).
   */
  startPropPush(cmd) {
    if (!cmd?.oid) return;
    const sys = this._ensurePropBodies();
    if (!sys) return;
    sys.pushTo(cmd.oid, cmd.fx, cmd.fy, { impulse: !!cmd.impulse });
    this._rebuildObjects();
  },

  /** Высота поверхности (м) под точкой поля — потолок 3D-зоны от неё. */
  _propFootY(fx, fy) {
    const g = getSmoothGrid(this.world);
    if (!g) return FLOOR_TOP_M;
    const sy = renderedSurfaceY(g, fx, fy);
    return sy != null ? sy : FLOOR_TOP_M;
  },

  /**
   * Гравитационное поле наложено/обновлено (пришло из ядра): немедленно
   * разбудить спящие пропы в 3D-объёме зоны (клетки поля + столб
   * GRAVITY_ZONE_H над поверхностью) — переворот g сразу поднимает их,
   * не дожидаясь пинка («наложил и пихал, чтобы увидеть результат»).
   */
  onGravityFieldTouched() {
    const sys = this._ensurePropBodies();
    if (!sys) return 0;
    const w = this.world;
    if (!w) return 0;
    const offX = (w.w - 1) / 2, offY = (w.h - 1) / 2;
    let touched = 0;
    for (const [oid, e] of sys.bodies()) {
      if (e.held || e.flight) continue;
      const b = e.body;
      const fx = b.position.x / CELL_M + offX;
      const fy = b.position.z / CELL_M + offY;
      const x = Math.round(fx), y = Math.round(fy);
      if (this._cellGravityScale(x, y) === 1) continue;
      const footY = this._propFootY(fx, fy);
      if (b.position.y > footY + GRAVITY_ZONE_H) continue; // выше потолка зоны
      b.wakeUp();
      touched++;
    }
    if (touched) this._lastGravityWake = { n: touched, t: performance.now() };
    return touched;
  },

  /**
   * Клетки антигравитации над водой (для renderFrame): [{mx, mz, ceil, k}] —
   * центр клетки в метрах сцены, потолок зоны, интенсивность |scale-1|.
   * Кэш на кадр: скан полей раз в ~0.5 с, дешёвый общий список.
   */
  _waterGravCells(time) {
    if (!this._waterMeshes.length) return null;
    if (!this._gravCellsCache || time - this._gravCellsCache.t > 0.5) {
      const w = this.world;
      const offX = (w.w - 1) / 2, offY = (w.h - 1) / 2;
      const cells = [];
      for (let x = 0; x < w.w; x++) {
        for (let y = 0; y < w.h; y++) {
          const s = this._cellGravityScale(x, y);
          if (s === 1) continue;
          cells.push({
            x, y,
            mx: (x - offX) * CELL_M,
            mz: (y - offY) * CELL_M,
            ceil: this._propFootY(x, y) + GRAVITY_ZONE_H,
            k: Math.min(1, Math.abs(s - 1)),
          });
        }
      }
      this._gravCellsCache = { t: time, cells };
    }
    return this._gravCellsCache.cells.length ? this._gravCellsCache.cells : null;
  },

  /** Мир постоянных тел пропов (лениво): рельеф + статика по сигнатурам. */
  _ensurePropBodies() {
    const w = this.world?.w, h = this.world?.h;
    if (!w || !h) return null;
    if (!this._propBodies) {
      this._propBodies = new PropBodySystem({
        onFacts: (facts) => this.onPropFacts?.(facts),
      });
      this._bodiesHfKey = null;
    }
    const g = getSmoothGrid(this.world);
    const hfKey = `${w}x${h}:${this.world?._coreHeightGrid?.ver ?? (g ? 'L' : 'n')}`;
    if (hfKey !== this._bodiesHfKey) {
      const hadHf = this._bodiesHfKey != null;
      this._bodiesHfKey = hfKey;
      const off = (w - 1) / 2;
      this._propBodies.ensureWorld(w, h, g
        ? (mx, mz) => renderedSurfaceY(g, mx / CELL_M + off, mz / CELL_M + (h - 1) / 2)
        : null, hfKey);
      // Сетка рельефа приехала после первого кадра — пересадить тела, иначе
      // ящик стартует в плоском heightfield и уезжает от столкновения.
      if (hadHf) this._propBodies.resnapToSurface();
    }
    this._propBodies._gravityAt = (mx, mz, my) => this._gravityVectorAt(mx, mz, my);
    return this._propBodies;
  },

  /**
   * Синхронизация тел пропов и статики (стены и пр. — НЕ пропы). Вызывается
   * из кадра; пересборка мешей (_rebuildObjects) синхронизирует список пропов.
   */
  _syncPropBodies(dt) {
    const sys = this._ensurePropBodies();
    if (!sys) return;
    // Статика: солидные НЕ-пропы (у пропов свои тела).
    let sig = '';
    const entries = [];
    const g = getSmoothGrid(this.world);
    const off = (this.world.w - 1) / 2;
    const surfaceOf = (x, y) => (g ? (renderedSurfaceY(g, x, y) ?? 0.05) : 0.05);
    for (let y = 0; y < this.world.h; y++) {
      for (let x = 0; x < this.world.w; x++) {
        const t = this.world.get(x, y);
        if (!t?.tile?.solid || t.destroyed) continue;
        if (t.oid != null && t.tile?.destructible) continue; // живой проп — у него тело
        const topM = t.tile?.topM ?? 2.8;
        sig += `${t.id},${x},${y},${t.elevM || 0};`;
        const p = this.cellPos(x, y, 0);
        entries.push({
          x, y,
          mx: p.x, mz: p.z,
          halfX: 0.5, halfZ: 0.5,
          halfY: Math.max(0.05, topM / 2),
          topM,
          surface: surfaceOf(x, y),
        });
      }
    }
    if (sig !== this._bodiesStaticsSig) {
      this._bodiesStaticsSig = sig;
      sys.syncStatics(entries);
    }
    sys.syncActors(this._actorProxyList());
    sys.update(dt);
    // Осадка: тело тихо лежит в новой клетке → ядро следует за правдой.
    const settles = sys.consumeSettles();
    if (settles.length) this.onPropSettle?.(settles);
    const poses = sys.drainRestPoses();
    if (poses.length) this.onPropPoses?.(poses); // непрерывные крыши → ядро (этап A)
    const dposes = this._debris?.drainDebrisPoses?.();
    if (dposes && dposes.length) this.onDebrisPoses?.(dposes); // сага 1b: диски занятости обломков → ядро
  },

  /** Прокси-список актёров для мира физики (позы групп рендера). */
  _actorProxyList() {
    const list = [];
    for (const [key, group] of this._actors || []) {
      if (!key.startsWith('id:')) continue;
      const id = Number(key.slice(3));
      if (Number.isFinite(id)) list.push({ id, mx: group.position.x, mz: group.position.z, y: group.position.y });
    }
    return list;
  },

  /** Список пропов для постоянных тел (после _rebuildObjects). */
  _syncPropBodyList() {
    const sys = this._ensurePropBodies();
    if (!sys) return;
    const list = [];
    for (const mesh of this._objMeshes.values()) {
      const oid = mesh.userData?.oid;
      if (oid == null) continue;
      if (mesh.userData?.cut) continue; // культя (этап 2) — тело пропа исчезло
      // Тело пропа — из КАРТОЧКИ сущности (мета ядра); kind — fallback-ключ.
      const card = mesh.userData.tileMeta?.body || null;
      list.push({ oid, kind: mesh.userData.obj === 'barrel' ? 'barrel' : 'crate', x: mesh.userData.cellX, y: mesh.userData.cellY, body: card });
    }
    sys.syncProps(list, (x, y) => { const p = this.cellPos(x, y, 0); return { mx: p.x, mz: p.z }; });
  },

  _placeObjectMesh(mesh, x, y) {
    const base = this.cellPos(x, y, 0);
    mesh.position.x = base.x;
    mesh.position.z = base.z;
    const baseOff = (mesh.userData.baseY ?? FLOOR_TOP_M) - FLOOR_TOP_M;
    mesh.position.y = this._propFootY(x, y) + baseOff;
    mesh.rotation.set(0, 0, 0);
  },

  _tagObjectMesh(mesh, cell, x, y) {
    mesh.userData.cellX = x;
    mesh.userData.cellY = y;
    mesh.userData.oid = isMovableProp(cell) ? cell.oid : null;
    mesh.userData.cut = !!cell.cut; // машина состояний (этап 2)
    mesh.userData.tileMeta = cell.tile; // карточка сущности (тело пропа из меты)
  },

  _syncPropMeshes() {
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.cellX == null) continue;
      const oid = mesh.userData.oid;
      const lx = mesh.userData.cellX;
      const ly = mesh.userData.cellY;
      const slide = oid != null ? this._propSlides.get(oid) : null;
      // «Живые пропы» ч.2: постоянное тело — непрерывная поза из физики
      // (происхождение меша учтено: ящик — низ, бочка — центр).
      const pose = oid != null ? this._propBodies?.pose(oid) : null;
      if (pose) {
        const q = pose.quat;
        mesh.quaternion.set(q.x, q.y, q.z, q.w);
        if (mesh.userData.obj === 'barrel') {
          mesh.position.set(pose.x, pose.y, pose.z); // origin = центр
        } else {
          const off = new THREE.Vector3(0, pose.half, 0).applyQuaternion(mesh.quaternion);
          mesh.position.set(pose.x - off.x, pose.y - off.y, pose.z - off.z); // origin = низ
        }
        continue;
      }
      const r = slide ? slide.renderPos(lx, ly) : { x: lx, y: ly, hop: 0, spin: 0, rollAxis: null };
      const base = this.cellPos(r.x, r.y, 0);
      mesh.position.x = base.x;
      mesh.position.z = base.z;
      const baseOff = (mesh.userData.baseY ?? FLOOR_TOP_M) - FLOOR_TOP_M;
      mesh.position.y = this._propFootY(r.x, r.y) + baseOff + (r.hop || 0);
      // Полёт пропа (этап 1): честный поворот тела из физики.
      if (r.quat) {
        mesh.quaternion.set(r.quat.x, r.quat.y, r.quat.z, r.quat.w);
      } else if (mesh.userData.obj === 'barrel' && r.rollAxis) {
        const { dx, dy } = r.rollAxis;
        if (dx !== 0) mesh.rotation.z = (r.spin || 0) * (dx > 0 ? 1 : -1);
        else if (dy !== 0) mesh.rotation.x = (r.spin || 0) * (dy > 0 ? -1 : 1);
      } else if (mesh.userData.obj === 'crate' && r.spin) {
        mesh.rotation.y = r.spin * 0.35;
      } else if (!slide?.isAnimating()) {
        mesh.rotation.set(0, 0, 0);
      }
    }
    // Полоски HP пропов: следуют за мешем (в т.ч. полёт по позе физики).
    // Частичные заглушки view (тесты) могут не иметь _propBars — защита.
    for (const bar of this._propBars?.values() || []) {
      const m = bar.userData?.mesh;
      if (m) bar.position.set(m.position.x, m.position.y + (bar.userData.topOff ?? 1), m.position.z);
    }
  },

  /** Полоски HP пропов (решение юзера 2026-11-29): видимы у ПОВРЕЖДЁННЫХ
   * (hp < maxHp карточки; у культуры maxHp = CutHp), цвет как у актёров.
   * Unlit (MeshBasicMaterial) — не кастуют тень и не затемняются светом;
   * castShadow=false явно. Пересчитываются в _rebuildObjects (state-apply
   * меняет cell.hp/срезает ключ :cut → пересоздание). */
  _syncPropHpBars() {
    if (!this.scene || !this.world) return;
    if (!this._propBars) this._propBars = new Map(); // частичная заглушка view (тесты)
    if (!this._propBarGroup) {
      this._propBarGroup = new THREE.Group();
      this.scene.add(this._propBarGroup);
    }
    const wanted = new Map();
    for (const [key, mesh] of this._objMeshes) {
      const meta = mesh.userData?.tileMeta;
      if (!meta?.destructible) continue;
      const cell = this.world.get(mesh.userData.cellX, mesh.userData.cellY);
      if (!cell || cell.hp <= 0) continue;
      const maxHp = Math.max(1, cell.cut ? (meta.cutHp ?? meta.hp ?? 1) : (meta.hp ?? 1));
      if (cell.hp >= maxHp) continue; // целый проп — полоска не нужна
      wanted.set(key, { mesh, ratio: Math.max(0.05, cell.hp / maxHp) });
    }
    for (const [key, bar] of this._propBars) {
      if (wanted.has(key)) continue;
      this._propBarGroup.remove(bar);
      bar.geometry?.dispose?.();
      bar.material?.dispose?.();
      if (bar.userData?.mesh) bar.userData.mesh.userData.hpBar = null;
      this._propBars.delete(key);
    }
    for (const [key, it] of wanted) {
      let bar = this._propBars.get(key);
      if (!bar) {
        bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.055, 0.05), new THREE.MeshBasicMaterial({ color: 0x5fd35f }));
        bar.castShadow = false; // полоска без тени (решение юзера)
        bar.receiveShadow = false;
        this._propBarGroup.add(bar);
        this._propBars.set(key, bar);
        bar.userData.mesh = it.mesh;
        it.mesh.userData.hpBar = bar;
      }
      bar.visible = this._hpBars !== false;
      bar.scale.x = it.ratio;
      bar.material.color.set(it.ratio > 0.4 ? 0x5fd35f : 0xe05a3a);
      this._placePropBar(bar, it.mesh);
    }
  },

  /** Бар над мешем пропа: верх из мировой капсулы меша (честно для культи,
   * бочки-центра и куста). topOff кешируется, кадр только переносит позицию. */
  _placePropBar(bar, mesh) {
    try {
      const box = new THREE.Box3().setFromObject(mesh);
      bar.userData.topOff = Math.max(0.3, box.max.y - mesh.position.y) + 0.12;
    } catch { bar.userData.topOff = 1; }
    bar.position.set(mesh.position.x, mesh.position.y + bar.userData.topOff, mesh.position.z);
  },

  // ---- Объекты поля: текстурные меши с плавной геометрией ----
  _rebuildObjects() {
    if (!this.world) return;
    const w = this.world.w;
    const h = this.world.h;
    const wanted = new Map();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const t = this.world.get(x, y);
        if (t && isSceneObject(t)) {
          const key = this._objectMeshKey(t, x, y);
          wanted.set(key, { x, y, t, key });
        }
      }
    }
    for (const [key, mesh] of this._objMeshes) {
      if (!wanted.has(key)) {
        // Полная отвязка: клетка пропа в ядре ПУСТА, пока тело летит («проп в
        // воздухе») — меш не выбрасывать, рендерит поза тела физики. Когда
        // осадка якорит клетку и state вернёт тайл (ключ уже другой), старый
        // меш удаляем — по одному мешу на oid.
        const keepOid = mesh.userData.oid;
        if (keepOid != null && this._propBodies?.bodyOf(keepOid)) {
          let cellBack = false;
          for (const it of wanted.values()) { if (it.t?.oid === keepOid) { cellBack = true; break; } }
          if (!cellBack) continue;
        }
        this._objects.remove(mesh);
        mesh.traverse((o) => {
          if (o.isMesh) {
            o.geometry?.dispose?.();
            if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
            else o.material?.dispose?.();
          }
        });
        if (mesh.userData.oid != null) this._propSlides.delete(mesh.userData.oid);
        this._objMeshes.delete(key);
      }
    }
    for (const [key, item] of wanted) {
      let mesh = this._objMeshes.get(key);
      if (mesh) {
        this._tagObjectMesh(mesh, item.t, item.x, item.y);
        const slide = item.t.oid != null ? this._propSlides.get(item.t.oid) : null;
        if (!slide?.isAnimating()) this._placeObjectMesh(mesh, item.x, item.y);
        continue;
      }
      mesh = this._makeObjectMesh(item.t, item.x, item.y);
      if (mesh) {
        this._tagObjectMesh(mesh, item.t, item.x, item.y);
        this._objects.add(mesh);
        this._objMeshes.set(key, mesh);
      }
    }
    this._waterMeshes.length = 0;
    for (const mesh of this._objMeshes.values()) {
      if (mesh.userData.obj === 'water') this._waterMeshes.push(mesh);
    }
    this._syncPropBodyList(); // постоянные тела пропов (создать/убрать)
    this._syncPropMeshes();
    this._syncPropHpBars(); // полоски HP пропов (решение юзера 2026-11-29)
    // Ховер-перф (#237): живые меши сменились → кэши targets/пика invalidate
    // (BVH держит только статику slab'ов и не инвалидируется).
    this._objsVer++;
    this._pickDirty = true;
  },

  _makeObjectMesh(t, x, y) {
    const id = t.tile.id;
    const pos = this.cellPos(x, y, 0);
    // Карточка сущности (docs/entity-cards.md): модель — хинт из данных
    // (фабрики остаются в JS); id-цепочка — fallback для тайлов без Model.
    const model = t.tile.model || '';
    if (model === 'bush') return this._makeBush(pos, t);
    if (model === 'crate') return this._makeCrate(pos, t);
    if (model === 'barrel') return this._makeBarrel(pos, t);
    if (model === 'crystal') return this._makeCrystal(pos, t);
    if (model === 'lowWall') return this._makeLowWall(pos, t);
    if (id === TILES.BUSH.id) return this._makeBush(pos, t);
    if (id === TILES.CRATE.id) return this._makeCrate(pos, t);
    if (id === TILES.BARREL.id) return this._makeBarrel(pos, t);
    if (id === TILES.CRYSTAL.id) return this._makeCrystal(pos, t);
    if (id === TILES.LOW_WALL.id || id === TILES.LOW_WALL_TALL.id) return this._makeLowWall(pos, t);
    return null;
  },

  // Куст: куча сфер-листьёв с текстурой листва (не куб, а плавные объёмы).
  _makeBush(pos, t) {
    const group = new THREE.Group();
    const foliage = this._makeFoliageTexture();
    const baseMat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: foliage || undefined,
      emissive: 0x14230c, emissiveIntensity: 0.2,
    });
    const leafMat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: foliage || undefined,
      emissive: 0x1a2e0e, emissiveIntensity: 0.25,
    });
    // 3–5 сфер, слегка чередуясь — плавная кустовая форма.
    const blobs = [
      [0.0, 0.42, 0.0, 0.46],
      [0.24, 0.5, 0.1, 0.34],
      [-0.24, 0.5, -0.1, 0.34],
      [0.1, 0.66, -0.18, 0.28],
      [-0.12, 0.66, 0.16, 0.28],
    ];
    blobs.forEach(([bx, by, bz, br], i) => {
      const m = i === 0 ? baseMat : leafMat;
      const s = new THREE.Mesh(this._geos.sphere, m);
      s.position.set(bx, by, bz);
      s.scale.set(br, br * 0.85, br);
      s.rotation.y = i * 0.9;
      group.add(s);
    });
    // тонкий стебель/корень
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.06, 0.3, 6),
      new THREE.MeshLambertMaterial({ color: 0x4a3a22 }),
    );
    stem.position.y = 0.15;
    group.add(stem);
    group.position.copy(pos);
    group.userData.obj = 'bush';
    group.userData.baseY = group.position.y;
    return group;
  },

  // Ящик: скруглённый, чуть ниже исходной высоты.
  _makeCrate(pos, t) {
    // Машина состояний (этап 2): культя разрезанного ящика — CutTopM.
    const baseTop = t.cut ? (t.tile.cutTopM ?? (t.tile.topM || TILE_TOPS.CRATE) * 0.5) : (t.tile.topM || TILE_TOPS.CRATE);
    const topM = baseTop * 0.9;
    const geo = this._makeCrateGeometry(0.86, topM, 0.86, CRATE_MESH_BEVEL_M);
    const wood = this._makeWoodTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: wood || undefined,
      emissive: 0x2a1a08, emissiveIntensity: 0.15,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05;
    mesh.userData.obj = 'crate';
    mesh.userData.baseY = mesh.position.y;
    // Деревянная стяжка-обод (прочность/декор) — локальная позиция.
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.05, 0.88),
      new THREE.MeshLambertMaterial({ color: 0x4a3018 }),
    );
    band.position.set(0, topM * 0.5, 0);
    mesh.add(band);
    return mesh;
  },

  _makeLowWall(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.LOW_WALL;
    const geo = new THREE.BoxGeometry(0.92, topM, 0.22);
    const mat = new THREE.MeshLambertMaterial({ color: 0x8b7355, emissive: 0x2a2218, emissiveIntensity: 0.15 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05 + topM / 2;
    mesh.userData.obj = 'low_wall';
    mesh.userData.baseY = mesh.position.y;
    return mesh;
  },

  // Бочка: цилиндр с деревом и металлическими обручами.
  _makeBarrel(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.BARREL;
    const geo = new THREE.CylinderGeometry(0.34, 0.38, topM, 14, 1);
    const wood = this._makeWoodTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: wood || undefined,
      emissive: 0x241408, emissiveIntensity: 0.12,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.05 + topM / 2;
    mesh.userData.obj = 'barrel';
    mesh.userData.baseY = mesh.position.y;
    const metalMat = new THREE.MeshLambertMaterial({ color: 0x6a6a72, emissive: 0x222228, emissiveIntensity: 0.3 });
    for (const by of [-0.35, 0, 0.35]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 6, 14), metalMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = by;
      mesh.add(ring);
    }
    return mesh;
  },

  // Кристалл: сглаженные многогранники.
  _makeCrystal(pos, t) {
    const topM = t.tile.topM || TILE_TOPS.CRYSTAL;
    const group = new THREE.Group();
    const geo = new THREE.IcosahedronGeometry(0.34, 1);
    const mat = new THREE.MeshLambertMaterial({
      color: 0xb9a3ff, emissive: 0x6a4cc4, emissiveIntensity: 0.55,
      transparent: true, opacity: 0.85,
    });
    const main = new THREE.Mesh(geo, mat);
    main.scale.set(0.7, topM / 0.64, 0.7);
    main.position.y = topM / 2 + 0.05;
    group.add(main);
    // Вспомогательный кристалл
    const small = new THREE.Mesh(geo, mat);
    small.scale.set(0.4, 0.55, 0.4);
    small.position.set(0.2, 0.3 + 0.05, 0.1);
    small.rotation.z = 0.3;
    group.add(small);
    group.position.copy(pos);
    group.userData.obj = 'crystal';
    return group;
  },

  // Вода (клетка): плоскость с подструктурой и водной текстурой, лёгкая волна.
  _makeWaterTile(pos, t) {
    const geo = new THREE.PlaneGeometry(0.94, 0.94, 8, 8);
    geo.rotateX(-Math.PI / 2);
    const waterTex = this._makeWaterTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: waterTex, transparent: true, opacity: 0.82,
      emissive: 0x184a6a, emissiveIntensity: 0.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.07;
    mesh.userData.obj = 'water';
    mesh.userData.basePos = geo.attributes.position.array.slice(0);
    this._waterMeshes.push(mesh);
    return mesh;
  },

  // Нефть (клетка): плоская тёмная поверхность с радужным блеском.
  _makeOilTile(pos, t) {
    const geo = new THREE.CircleGeometry(0.46, 18);
    geo.rotateX(-Math.PI / 2);
    const oilTex = this._makeOilTexture();
    const mat = new THREE.MeshLambertMaterial({
      color: 0xffffff, map: oilTex || undefined, transparent: true, opacity: 0.92,
      emissive: 0x0a0a12, emissiveIntensity: 0.3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.065;
    mesh.userData.obj = 'oil';
    return mesh;
  },
};
