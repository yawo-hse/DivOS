// =============================================================
// DivOS — BoardView: актёры (герой и NPC): меши, позы, синхронизация.
// Функции-модуль (пункт 3, вариант A): экспорт — функции (view, ...).
// Делегаты с прежними именами — устанавливаются на BoardView.prototype
// в js/view3d.js по экспортам модуля (DELEGATE_MODULES).
// Контракт — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { ACTOR_RIG_REF_M, GRAVITY_ZONE_H, MOVE_MS_PER_CELL, actorHeightM } from './scale.js';
import { Ragdoll } from './ragdoll.js?v=dev-green-197';
import { capturePoseHome, enforceActorPose } from './poseGuard.js?v=dev-green-197';
import { renderedSurfaceY, getSmoothGrid } from './terrainSmooth.js?v=dev-green-197';
import { getHeroModel as heroModelSpec, loadHeroGltf } from './heroModel.js';
import { pathLooksLikeJump } from './jumpReach.js';
import { TILE, actorFootY, boardOffset } from './view3dShared.js';

  /**
   * Страж позы: переворот и тело под полом не остаются на экране.
   * Строка уходит в лог боя не чаще раза в две секунды на актёра.
   */
export function _keepActorPose(view, actor, group) {
  if (view.poseGuardEnabled === false) return;
  const note = enforceActorPose(group, {
    name: actor.name || actor.template || 'актёр',
    now: typeof performance !== 'undefined' ? performance.now() : Date.now(),
  });
  if (!note) return;
  (view.poseLog || (view.poseLog = [])).push({ text: note, kind: 'pose' });
  if (view.poseLog.length > 40) view.poseLog.shift();
  view.onPoseLog?.(note);
}

  /** Нижняя точка меша в мире. Для кожи — вершины после костей, не bind-бокс. */
export function _actorMeshMinY(view, group) {
  let min = Infinity;
  const v = new THREE.Vector3();
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!o.isMesh || o.userData?._accessory) return;
    if (o === group.userData.hp || o === group.userData.ring) return;
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 180));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i);
      if (o.isSkinnedMesh) o.applyBoneTransform(i, v);
      v.applyMatrix4(o.matrixWorld);
      if (v.y < min) min = v.y;
    }
  });
  return Number.isFinite(min) ? min : group.position.y;
}

  /** Позиция покоя актёра в мире: его логическая клетка (куда пришёл
   *  толчок/шаг) и высота ног в ней. Ровно сюда обычная синхронизация
   *  поставит группу после ragdoll, поэтому возврат из физики в rest
   *  не даёт рывка. Отличается от `cellPos(renderPos())`, пока идёт
   *  интерполяция шага (первые MOVE_MS_PER_CELL мс). */
export function _actorRestPos(view, a) {
  // Rest для ragdoll: логическая точка посадки слэма (payload.to, дробные
  // метры). Не центр якорной клетки (рывок ⅓ м на стыке) и не renderPos:
  // в первый кадр слэма путь только начался, renderPos ≈ from — тела получили
  // rest = from, кламп пускал их на ±0.25 м и весь перелёт ломался.
  // Стояночный офсет УДАЛЁН (отзыв юзера): сдвиг моделей от центра клетки
  // был нужен, когда акторы умели стоять только в центре (микрогрида не
  // было); теперь посадка непрерывная — офсет лишь уводил акторов с
  // фактической позиции (заметнее всего на объектах: сдвиг с центра ящика).
  const pl = a.anim?.ragdoll;
  const rp = (pl && pl.to) ? pl.to : (a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 });
  const lift = actorFootY(view.world, a, { x: a.x, y: a.y, z: a.z || 0 }, true);
  return view.cellPos(rp.x, rp.y, lift);
}

export function _syncActors(view, actors, time, flashes, dt = 0.016) {
  // Ragdoll-модуль: шаг физики раз в кадр (ленивая инициализация).
  if (!view._ragdoll) {
    Ragdoll.init({
      cellPos: (x, y, lift = 0) => view.cellPos(x, y, lift),
      obstacleHeightAt: (x, y) => view.world?.get(x, y)?.tile?.topM ?? 1.4,
      tileM: TILE,
    });
    view._ragdoll = Ragdoll;
  }
  try {
    view._ragdoll.update(dt);
  } catch (err) {
    console.error(err);
    view._ragdoll.clearAll();
  }
  // Свободный мир ч.1: обломки (физика + синк мешей; статика — по сигнатуре мира).
  if (view._debris) {
    try {
      view._debris.update(dt, view.world, {
        tileTop: (t) => (t.tile?.topM != null ? t.tile.topM : (t.tile?.solid ? 2.8 : 0.05)),
        cellCenter: (x, y) => { const p = view.cellPos(x, y, 0); return { mx: p.x, mz: p.z }; },
        // Сглаженная поверхность (renderedSurfaceY — та же функция, что у
        // рендера и стопов): обломки лежат на ВИДИМОМ рельефе, не на ступенях.
        surfaceAt: (mx, mz) => {
          const g = getSmoothGrid(view.world);
          if (!g) return null;
          const { offX, offY } = boardOffset(view.world);
          return renderedSurfaceY(g, mx + offX, mz + offY);
        },
      });
    } catch (err) {
      console.error(err);
      view._debris.clear();
    }
  }

  const alive = new Set();
  for (const a of actors) {
    const key = a.id != null ? `id:${a.id}` : `p:${a.x},${a.y},${a.name}`;
    alive.add(key);
    const wantKind = view._actorModelKind(a);
    let group = view._actors.get(key);
    const wantH = actorHeightM(a);
    if (group && (wantKind !== group.userData.modelKind || Math.abs((group.userData.heightM ?? wantH) - wantH) > 1e-3)) {
      view._dropActor(key, group);
      group = null;
    }
    if (!group) {
      group = view._makeActor(a);
      group.userData.heightM = wantH;
      view.board.add(group);
      view._actors.set(key, group);
      view._decorateEnemy(a, group); // детальные аксессуары врагов (оружие/одежда/глаза)
    }
    // Домашняя поза — до ragdoll и до процедурного завала, иначе страж
    // запомнит уже сломанный скелет.
    if (!group.userData.poseHome) capturePoseHome(group);
    const pos = a.renderPos?.() || { x: a.x, y: a.y, z: a.z || 0 };
    const phase = a.anim?.bob || 0;
    const path = a._movePath;
    const moving = !!(path && path.length >= 2);
    const jumping = moving && pathLooksLikeJump(path);
    const walking = moving && !jumping;
    const act = a.anim?.act || 0;
    const hurtAmt = a.anim?.hurt || 0;
    const bob = Math.sin(time * (walking ? 6.5 : jumping ? 3.2 : 2) + phase) * (walking ? 0.04 : jumping ? 0.008 : 0.012);
    const footY = actorFootY(view.world, a, pos, !jumping);
    const levit = view._actorGravityLift(a, pos, footY);
    const p = view.cellPos(pos.x, pos.y, footY + levit);

    // Ragdoll (гибрид «hit-react»): физика ведёт позу на время слэма,
    // затем плавный возврат. Обычная процедурная анимация пропускается.
    // Rest — ЛОГИЧЕСКАЯ клетка актёра (итог толчка), а не текущая
    // интерполированная renderPos: на первом кадре слэма группа ещё стоит
    // в клетке «откуда», и возврат в неё после ragdoll был бы рывком в
    // итоговую клетку на следующем же кадре.
    let ragdollOn = false;
    try {
      ragdollOn = view._ragdoll.syncActor(a, group, view._actorRestPos(a));
    } catch (err) {
      console.error(err);
      view._ragdoll.clearAll();
    }
    if (ragdollOn) {
      view._applyActorState(a, group, key, flashes, hurtAmt);
      view._keepActorPose(a, group);
      continue;
    }

    // Плавный поворот: при ходьбе — по направлению сегмента пути, иначе к facing.
    let targetYaw = Math.PI - view._facingAngle(a.facing ?? 0);
    let jumpPhase = 0;
    if (moving && path?.length >= 2) {
      const u = Math.min(1, (Date.now() - (a._moveStart || 0)) / (a._moveMs || MOVE_MS_PER_CELL));
      jumpPhase = u;
      const n = path.length - 1;
      const t = u * n;
      const i = Math.min(n - 1, Math.floor(t));
      const seg = path[i + 1];
      const from = path[i];
      const dx = seg.x - from.x;
      const dy = seg.y - from.y;
      if (dx || dy) targetYaw = Math.PI - Math.atan2(dx, -dy);
    }
    if (group.userData.visualYaw == null) group.userData.visualYaw = targetYaw;
    group.userData.visualYaw = view._easeAngle(group.userData.visualYaw, targetYaw, 0.17);
    const tiltX = jumping ? -0.38 * Math.sin(Math.PI * jumpPhase) : 0;
    group.rotation.set(tiltX, group.userData.visualYaw, 0);

    // Выпад при атаке / отскок при уроне — локально по Z (вперёд модели).
    const lunge = act * 0.28;
    const recoil = hurtAmt * 0.12;
    // Стояночный офсет удалён (отзыв юзера): микрогрид сажает акторов
    // непрерывно, офсет только уводил модель с фактической позиции.
    group.position.set(p.x, p.y, p.z);
    group.translateZ(lunge - recoil);
    if (group.userData.torso) {
      group.userData.torso.position.y = (group.userData.hipY ?? 0) + bob;
      if (group.userData.pelvis) {
        group.userData.pelvis.position.y = (group.userData.pelvisRestY ?? 0) + bob;
      }
    } else if (group.userData.blob) {
      group.userData.blob.position.y = (group.userData.blobRestY ?? 0) + bob;
    } else if (group.userData.core) {
      group.userData.core.position.y = (group.userData.coreRestY ?? 0) + bob;
    }

    // Конечности: idle / walk / attack (только у гуманоидов).
    if (group.userData.legs?.length) {
      const [hipL, hipR] = group.userData.legs;
      const [shL, shR] = group.userData.arms;
      const swing = walking
        ? Math.sin(time * 7.2 + phase) * 0.48
        : jumping
          ? Math.sin(Math.PI * jumpPhase) * 0.32
          : Math.sin(time * 1.6 + phase) * 0.08;
      const armAct = act * 1.1;
      hipL.rotation.x = swing;
      hipR.rotation.x = -swing;
      shL.rotation.x = -swing * 0.85 - armAct * 0.35;
      shR.rotation.x = swing * 0.85 - armAct * 0.9;
    }
    if (group.userData.head) {
      const rest = group.userData.headRestLocalY ?? (group.userData.headRestY ?? ACTOR_RIG_REF_M * 0.9);
      group.userData.head.position.y = rest + Math.sin(time * 1.8 + phase) * 0.015;
    }
    if (group.userData.blob) {
      const bs = group.userData.blobBaseScale || { x: 1, y: 1, z: 1 };
      const amp = walking ? 0.1 : 0.045;
      const squash = 1 + Math.sin(time * 3 + phase) * amp;
      group.userData.blob.scale.set(bs.x, bs.y * squash, bs.z);
    }
    if (group.userData.core) {
      group.userData.core.rotation.y = time * (group.userData.spin || 1.2);
    }
    if (group.userData.modelKind === 'heroGltf') {
      view._updateHeroGltfAnim(group, walking && !jumping, act, dt);
    }

    view._applyActorState(a, group, key, flashes, hurtAmt);
    group.userData.ring.visible = (!!a.isPlayer || !!a.isAlly) && !(view.mode === 'first' && a.isPlayer);
    group.userData.ring.material.color.set(a.isPlayer ? '#ffe28a' : '#5dff9a');
    group.visible = !(view.mode === 'first' && a.isPlayer);
    view._keepActorPose(a, group);
  }
  view._refreshBuildBadge?.(actors);
  for (const [key, group] of [...view._actors]) {
    if (!alive.has(key)) view._dropActor(key, group);
  }
}

export function _dropActor(view, key, group) {
  view.board.remove(group);
  group.userData.mixer?.stopAllAction?.();
  view._actors.delete(key);
}

export function _applyActorState(view, a, group, key, flashes, hurtAmt) {
  const hurt = flashes.some((f) => f.actor === a) || hurtAmt > 0.15;
  view._setActorHurtTint(group, hurt, a.color || '#dddddd');
  const ratio = a.maxHp ? Math.max(0, a.hp / a.maxHp) : 1;
  group.userData.hp.scale.x = Math.max(0.05, ratio);
  group.userData.hp.material.color.set(ratio > 0.4 ? '#5fd35f' : '#e05a3a');
  group.userData.cell = { x: a.x, y: a.y };
  group.userData.actorRef = a;
  group.userData.key = key;
}

  /** Выбор модели героя: загружает (с кэшированием) и пересоздаёт героя. */
export function setHeroModel(view, modelId) {
  view._heroModelId = modelId;
  const model = heroModelSpec(modelId);
  if (!model.path) {
    view._heroGltf = null;
    view._rebuildPlayerActors();
    return;
  }
  loadHeroGltf(modelId).then((t) => {
    if (view._heroModelId !== modelId) return;
    view._heroGltf = t;
    view._rebuildPlayerActors();
  });
}

  /** Текущий id модели героя. */
export function getHeroModel(view) {
  return view._heroModelId;
}

export function _rebuildPlayerActors(view) {
  for (const [key, group] of [...view._actors]) {
    if (!group.userData.isPlayer) continue;
    view._dropActor(key, group);
  }
}

  /**
   * Левитация актёра в 3D-зоне гравитации: антигравитация мягко поднимает
   * персонажа к потолку зоны (парение с покачиванием), выход из зоны —
   * плавный спуск на землю. Возврат: подъём в метрах (0 = вне зоны).
   * Чисто визуальный слой над логическим Z ядра — ходы/боёвка не меняются.
   */
export function _actorGravityLift(view, a, pos, footY) {
  const scale = view._cellGravityScale?.(a.x, a.y) ?? 1;
  const inZone = scale !== 1;
  const now = Date.now();
  if (inZone) {
    if (!a._gravLiftStart) a._gravLiftStart = now;
    if (!a._gravLiftVal) a._gravLiftVal = 0;
  } else if (a._gravLiftVal) {
    // Вышли из зоны: плавный спуск, след не рвём.
    a._gravLiftVal = Math.max(0, a._gravLiftVal - 0.04);
    if (a._gravLiftVal <= 0) { a._gravLiftStart = null; return 0; }
    return a._gravLiftVal;
  } else return 0;
  const inverted = scale < 0;
  const ceil = view._propFootY?.(a.x, a.y) ?? footY;
  const zoneTop = ceil + GRAVITY_ZONE_H;
  const lift = Math.max(0, zoneTop - footY - 0.35); // запас над головой
  if (lift <= 0) return a._gravLiftVal || 0;
  const prog = Math.min(1, (now - a._gravLiftStart) / 900); // взлетает ~0.9 с
  const bob = Math.sin(now / 1000 * 1.6 + (a.anim?.bob || 0)) * 0.08;
  const target = inverted ? lift + bob : Math.max(0, 0.12 * (1 - scale)) + bob * 0.4;
  a._gravLiftVal = target * prog + (a._gravLiftVal || 0) * (1 - prog);
  return a._gravLiftVal;
}
