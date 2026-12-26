// =============================================================
// DivOS — BoardView: фабрики мешей актёров (капсула, glTF-герой, гуманоид, слизень, элементаль).
// Mixin, вынесен из монолита js/view3d.js дословно (имена и this прежние):
// view3d.js подмешивает объект в BoardView.prototype через Object.assign.
// Контракт экстракции — test/view3d_split.test.mjs.
// =============================================================
import * as THREE from './vendor/three.module.js';
import { actorHeightM, ACTOR_RIG_REF_M } from './scale.js';
import { decorateHumanoid, decorateSlime, decorateHeroGltfEnemy } from './enemyAccessories.js';
import { getEnemySpec } from './enemyModels.js';
import { cloneHeroScene, findAnimation, getHeroModel, HERO_ANIM_NAMES } from './heroModel.js';
import { hexColor } from './view3dShared.js';

export const actorModelMethods = {
  _actorModelKind(a) {
    const t = a.template || '';
    if (t === 'slime') return 'slime';
    if (t.includes('elemental')) return 'elemental';
    if (a.isPlayer && getHeroModel(this._heroModelId).procedural) return 'capsule';
    if (a.isPlayer && this._heroGltf) return 'heroGltf';
    // Враги-гуманоиды со skinned-моделью уровня героя (visual в enemyModels.js):
    // тот же пайплайн, что у героя; пока шаблон не загружен — процедурный fallback.
    if (!a.isPlayer) {
      const vis = getEnemySpec(t)?.visual;
      if (vis && this._enemyGltfs[vis.modelId]) return 'heroGltf';
    }
    return 'humanoid';
  },

  /**
   * Детальные аксессуары врагов (оружие, одежда, глаза — спеки из
   * enemyModels.js). Вызывается один раз при создании группы, поэтому
   * работает и в чистом JS-режиме, и под Blazor: bridge.js проверяет тот же
   * флаг _decorated и пропускает уже декорированные группы. Новые меши
   * помечаются _accessory — ragdoll не включает их в физический bbox.
   */
  _decorateEnemy(a, group) {
    if (group.userData.isPlayer || group.userData._decorated) return;
    const kind = group.userData.modelKind;
    if (kind === 'heroGltf') {
      // Skinned-враг: аксессуар из спека (лук лучника) в ноду-слот/руку.
      decorateHeroGltfEnemy(group, a.template);
      group.userData._decorated = true;
      return;
    }
    if (kind !== 'humanoid' && kind !== 'slime') return;
    const before = new Set();
    group.traverse((o) => before.add(o));
    if (kind === 'humanoid') decorateHumanoid(group, a.template);
    else if (group.userData.blob) decorateSlime(group, group.userData.blob);
    group.traverse((o) => {
      if (!before.has(o) && o.isMesh) o.userData._accessory = true;
    });
    group.userData._decorated = true;
  },

  _makeActor(a) {
    const kind = this._actorModelKind(a);
    if (kind === 'heroGltf') return this._makeHeroGltfActor(a);
    if (kind === 'capsule') return this._makeCapsuleActor(a);
    if (kind === 'slime') return this._makeSlimeActor(a);
    if (kind === 'elemental') return this._makeElementalActor(a);
    return this._makeHumanoidActor(a);
  },

  _makeCapsuleActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const col = hexColor(a.color || '#d8d8e8');
    const radius = H * 0.16;
    const bodyH = H * 0.62;
    const cyl = Math.max(0.05, bodyH - radius * 2);
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius, cyl, 6, 12),
      new THREE.MeshLambertMaterial({ color: col, emissive: 0x000000 }),
    );
    body.position.y = (cyl + radius * 2) / 2;
    group.add(body);
    const headR = H * 0.13;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(headR, 14, 12),
      new THREE.MeshLambertMaterial({ color: col }),
    );
    head.position.y = body.position.y + cyl / 2 + radius + headR * 0.72;
    group.add(head);
    group.userData.modelKind = 'capsule';
    group.userData.blob = body;
    group.userData.blobRestY = body.position.y;
    group.userData.head = head;
    group.userData.headRestLocalY = head.position.y;
    return this._attachActorBasics(group, a, body, head.position.y, head.position.y + headR + H * 0.06);
  },

  _makeHeroGltfActor(a) {
    const group = new THREE.Group();
    // Игрок — выбранная модель героя; враг со спеком visual — его skinned-модель.
    const vis = a.isPlayer ? null : (getEnemySpec(a.template)?.visual || null);
    const tpl = a.isPlayer ? this._heroGltf : this._enemyGltfs[vis?.modelId];
    if (!tpl) return this._makeHumanoidActor(a); // шаблон ещё не готов — процедурный fallback
    const cfg = tpl.config;
    const model = cloneHeroScene(tpl);
    if (a.isPlayer) {
      // Клон делит материалы с шаблоном: вспышка урона героя (emissive) красила
      // бы и врагов на том же шаблоне (oga-knight = рыцарь + зелёный гоблин).
      // Клонируем материалы инстанса героя — изоляция эффектов.
      model.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = Array.isArray(o.material) ? o.material.map((m) => m.clone()) : o.material.clone();
        }
      });
    }
    model.traverse((o) => {
      if (o.isCamera || o.isLight) o.visible = false;
      // Скрыть запечённые ноды из спека (лишние щиты/мечи у врага).
      if (vis?.hide?.includes(o.name)) o.visible = false;
    });
    const height = actorHeightM(a);
    model.scale.setScalar((height / cfg.heightM) * cfg.scale * (vis?.scaleMul ?? 1));
    model.rotation.y = cfg.yaw;
    group.add(model);
    // Тинт врага: клонируем материалы (шаблон общий!) и умножаем цвет текстуры.
    if (vis?.tint) {
      const tint = new THREE.Color(vis.tint);
      const tintOne = (m) => { const c = m.clone(); if (c.color) c.color.multiply(tint); return c; };
      model.traverse((o) => {
        if (o.isMesh && o.material) {
          o.material = Array.isArray(o.material)
            ? o.material.map(tintOne)
            : tintOne(o.material);
        }
      });
    }
    model.updateMatrixWorld(true);
    const footBox = new THREE.Box3().setFromObject(model);
    model.position.y = -footBox.min.y;

    // Рука/слот под аксессуары (лук лучника из enemyAccessories).
    let handR = null, weaponSlot = null;
    model.traverse((o) => {
      const n = (o.name || '').replace(/^mixamorig:/, '').toLowerCase();
      if (!handR && ['hand.r', 'hand_r', 'palm.r', 'palm_r', 'righthand'].includes(n)) handR = o;
      if (vis?.weaponSlot && (o.name || '') === vis.weaponSlot) weaponSlot = o;
    });

    const mixer = new THREE.AnimationMixer(model);
    const anims = tpl.animations;
    const clips = {
      idle: findAnimation(anims, HERO_ANIM_NAMES.idle),
      walk: findAnimation(anims, HERO_ANIM_NAMES.walk),
      attack: findAnimation(anims, HERO_ANIM_NAMES.attack),
    };
    const actions = {};
    for (const [key, clip] of Object.entries(clips)) {
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      if (key === 'attack') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[key] = action;
    }
    if (actions.idle) actions.idle.play();
    if (a.isPlayer && typeof console !== 'undefined' && console.debug) {
      console.debug('Hero clips:', Object.fromEntries(
        Object.entries(actions).map(([k, a]) => [k, a.getClip().name]),
      ));
    }

    const box = new THREE.Box3().setFromObject(model);
    const barY = box.max.y + height * 0.04;

    const hp = new THREE.Mesh(
      new THREE.BoxGeometry(ACTOR_RIG_REF_M * 0.26, ACTOR_RIG_REF_M * 0.035, ACTOR_RIG_REF_M * 0.045),
      // Unlit (Basic): полоска не отбрасывает тень (_applyShadowFlags пропускает
      // isMeshBasicMaterial) и не затемняется светом (решение юзера 2026-11-29).
      new THREE.MeshBasicMaterial({ color: 0x5fd35f }),
    );
    hp.position.y = barY;
    hp.visible = this._hpBars !== false; // хоткей H
    group.add(hp);
    const ring = new THREE.Mesh(
      this._geos.ring,
      new THREE.MeshLambertMaterial({ color: 0xffe28a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    group.add(ring);

    group.userData.modelKind = 'heroGltf';
    group.userData.isPlayer = !!a.isPlayer;
    group.userData.model = model;
    group.userData.mixer = mixer;
    group.userData.animActions = actions;
    group.userData.animState = actions.idle ? 'idle' : null;
    group.userData.walkSpeed = cfg.walkSpeed;
    group.userData.body = model;
    group.userData.hp = hp;
    group.userData.ring = ring;
    group.userData.cell = { x: a.x, y: a.y };
    group.userData.key = a.id ?? `${a.x},${a.y},${a.name}`;
    group.userData.meshes = [];
    model.traverse((o) => { if (o.isMesh) group.userData.meshes.push(o); });
    group.userData.handR = handR;
    group.userData.weaponSlot = weaponSlot;
    group.userData.visualModelId = vis?.modelId ?? null;
    return group;
  },

  _updateHeroGltfAnim(group, walking, act, dt) {
    const { mixer, animActions } = group.userData;
    if (!mixer || !animActions) return;
    const delta = Math.max(0, dt || 0.016);
    mixer.update(delta);
    const now = Date.now();
    const attackUntil = group.userData.attackUntil || 0;
    const playingAttack = attackUntil > 0 && now < attackUntil;

    const walkSpeed = group.userData.walkSpeed || 1.55;
    let next = walking ? 'walk' : 'idle';
    const wantAttack = !walking && act > 0.25 && animActions.attack;
    if (wantAttack) next = 'attack';

    if (playingAttack && next === 'attack') return;

    if (next === 'attack') {
      const { animState } = group.userData;
      if (animState !== 'attack' || now >= attackUntil) {
        const to = animActions.attack;
        const from = animState ? animActions[animState] : null;
        if (from && from !== to) from.fadeOut(0.08);
        const speed = 1.35;
        to.reset().setEffectiveTimeScale(speed).fadeIn(0.08).play();
        group.userData.animState = 'attack';
        group.userData.attackUntil = now + (to.getClip().duration / speed) * 1000;
      }
      return;
    }

    if (attackUntil && now >= attackUntil) group.userData.attackUntil = 0;
    if (!animActions[next]) return;
    const { animState } = group.userData;
    if (animState === 'walk' && animActions.walk) {
      animActions.walk.setEffectiveTimeScale(walkSpeed);
    }
    if (next === animState) return;
    const to = animActions[next];
    const from = animState ? animActions[animState] : null;
    const speed = next === 'walk' ? walkSpeed : 1;
    to.reset().setEffectiveTimeScale(speed).fadeIn(0.1).play();
    if (from && from !== to) from.fadeOut(0.1);
    group.userData.animState = next;
  },

  _setActorHurtTint(group, hurt, baseHex) {
    if (group.userData.modelKind === 'heroGltf') {
      for (const m of group.userData.meshes || []) {
        if (!m.material) continue;
        if (hurt) {
          m.material.emissive?.set('#ff3300');
          if (m.material.emissiveIntensity != null) m.material.emissiveIntensity = 0.45;
        } else {
          m.material.emissive?.set('#000000');
          if (m.material.emissiveIntensity != null) m.material.emissiveIntensity = 0;
        }
      }
      return;
    }
    group.userData.body?.material?.color?.set(hurt ? '#ff6b6b' : (baseHex || '#dddddd'));
    group.userData.body?.material?.emissive?.set(hurt ? '#ff3300' : '#000000');
  },

  _attachActorBasics(group, a, body, headY, barY) {
    const hp = new THREE.Mesh(
      new THREE.BoxGeometry(ACTOR_RIG_REF_M * 0.26, ACTOR_RIG_REF_M * 0.035, ACTOR_RIG_REF_M * 0.045),
      // Unlit (Basic): не кастует тень и не затемняется (см. heroGltf-ветку).
      new THREE.MeshBasicMaterial({ color: 0x5fd35f }),
    );
    hp.position.y = barY;
    hp.visible = this._hpBars !== false; // хоткей H
    group.add(hp);
    const ring = new THREE.Mesh(
      this._geos.ring,
      new THREE.MeshLambertMaterial({ color: a.isPlayer ? 0xffe28a : 0x5dff9a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = !!a.isPlayer || !!a.isAlly;
    group.add(ring);
    group.userData.body = body;
    group.userData.hp = hp;
    group.userData.ring = ring;
    group.userData.cell = { x: a.x, y: a.y };
    group.userData.key = a.id ?? `${a.x},${a.y},${a.name}`;
    group.userData.isPlayer = !!a.isPlayer;
    if (headY != null) group.userData.headRestY = headY;
    return group;
  },

  _jointBall(r, color) {
    return new THREE.Mesh(
      new THREE.SphereGeometry(r, 8, 6),
      new THREE.MeshLambertMaterial({ color }),
    );
  },

  _makeHumanoidActor(a) {
    const group = new THREE.Group();
    const isGoblin = a.template === 'goblin';
    const H = actorHeightM(a);
    const ref = ACTOR_RIG_REF_M;
    group.scale.setScalar(H / ref);

    // У гоблинов ноги заметно короче при том же росте.
    const legLen = ref * (isGoblin ? 0.34 : 0.48);
    const legSpread = ref * (isGoblin ? 0.1 : 0.09);
    const bodyRadius = ref * (isGoblin ? 0.085 : 0.08);
    const bodyCyl = ref * (isGoblin ? 0.2 : 0.22);
    const torsoH = bodyRadius * 2 + bodyCyl;
    const jointR = ref * 0.058;
    const hipY = legLen + jointR;
    const shoulderY = hipY + torsoH - bodyRadius * 0.55;
    const armLen = ref * 0.26;
    // Плечи у поверхности капсулы, не в воздухе по бокам.
    const armSpread = bodyRadius * 1.08;
    const armHangAngle = 0.22; // низ руки наружу от торса (знак rotation.z разный слева/справа)
    const headY = hipY + torsoH + bodyRadius * 0.65;
    const headR = ref * (isGoblin ? 0.09 : 0.075);
    const barY = headY + headR + ref * 0.05;
    const col = hexColor(a.color || '#dddddd');
    const jointCol = isGoblin ? col : new THREE.Color(col).multiplyScalar(0.82);

    const legGeo = new THREE.CylinderGeometry(ref * 0.045, ref * 0.05, legLen, 6);
    const legMat = new THREE.MeshLambertMaterial({ color: isGoblin ? 0x3d5038 : 0x2a2a3a });

    const hipL = new THREE.Group();
    hipL.position.set(-legSpread, hipY, ref * 0.02);
    hipL.add(this._jointBall(jointR, jointCol));
    const legL = new THREE.Mesh(legGeo, legMat);
    legL.position.y = -jointR - legLen / 2;
    hipL.add(legL);

    const hipR = new THREE.Group();
    hipR.position.set(legSpread, hipY, ref * 0.02);
    hipR.add(this._jointBall(jointR, jointCol));
    const legR = new THREE.Mesh(legGeo, legMat);
    legR.position.y = -jointR - legLen / 2;
    hipR.add(legR);
    group.add(hipL, hipR);

    const pelvis = new THREE.Mesh(
      new THREE.BoxGeometry(legSpread * 2.35, ref * 0.09, ref * 0.13),
      new THREE.MeshLambertMaterial({ color: isGoblin ? col : 0x3a3a48 }),
    );
    const pelvisRestY = hipY - ref * 0.02;
    pelvis.position.set(0, pelvisRestY, ref * 0.02);
    group.add(pelvis);

    const torso = new THREE.Group();
    torso.position.y = hipY;
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(bodyRadius, bodyCyl, 4, 8),
      new THREE.MeshLambertMaterial({ color: col, emissive: 0x000000 }),
    );
    body.position.y = torsoH / 2;
    torso.add(body);

    const armGeo = new THREE.CylinderGeometry(ref * 0.026, ref * 0.029, armLen, 6);
    const armMat = new THREE.MeshLambertMaterial({ color: col });
    const shoulderLocalY = shoulderY - hipY;
    const shL = new THREE.Group();
    shL.position.set(-armSpread, shoulderLocalY, ref * 0.02);
    shL.rotation.z = -armHangAngle;
    shL.add(this._jointBall(jointR * 1.08, jointCol));
    const armL = new THREE.Mesh(armGeo, armMat);
    armL.position.set(-ref * 0.015, -jointR - armLen / 2, 0);
    shL.add(armL);
    const shR = new THREE.Group();
    shR.position.set(armSpread, shoulderLocalY, ref * 0.02);
    shR.rotation.z = armHangAngle;
    shR.add(this._jointBall(jointR * 1.08, jointCol));
    const armR = new THREE.Mesh(armGeo, armMat);
    armR.position.set(ref * 0.015, -jointR - armLen / 2, 0);
    shR.add(armR);
    torso.add(shL, shR);

    const headLocalY = shoulderY - hipY + bodyRadius * 0.85;
    const headGroup = new THREE.Group();
    headGroup.position.y = headLocalY;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(headR, 12, 10),
      new THREE.MeshLambertMaterial({ color: col }),
    );
    headGroup.add(head);
    if (isGoblin) {
      const earMat = new THREE.MeshLambertMaterial({ color: col });
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(headR * 0.38, headR * 0.95, 4), earMat);
        ear.position.set(side * headR * 1.02, headR * 0.15, 0);
        ear.rotation.z = side * 0.65;
        ear.rotation.x = -0.25;
        headGroup.add(ear);
      }
    }
    torso.add(headGroup);
    group.add(torso);

    this._attachActorBasics(group, a, body, headY, barY);
    group.userData.head = headGroup;
    group.userData.headRestLocalY = headLocalY;
    group.userData.legs = [hipL, hipR];
    group.userData.arms = [shL, shR];
    group.userData.torso = torso;
    group.userData.hipY = hipY;
    group.userData.pelvis = pelvis;
    group.userData.pelvisRestY = pelvisRestY;
    group.userData.modelKind = 'humanoid';
    return group;
  },

  _makeSlimeActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const r = H * 0.45;
    const col = hexColor(a.color || '#6abf8a');
    const blob = new THREE.Mesh(
      new THREE.SphereGeometry(r, 14, 12),
      new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.08 }),
    );
    const blobRestY = r * 0.82;
    blob.position.y = blobRestY;
    blob.scale.set(1.15, 0.75, 1.15);
    group.add(blob);
    const barY = H * 0.95;
    this._attachActorBasics(group, a, blob, null, barY);
    group.userData.blob = blob;
    group.userData.blobRestY = blobRestY;
    group.userData.blobBaseScale = { x: 1.15, y: 0.75, z: 1.15 };
    group.userData.modelKind = 'slime';
    return group;
  },

  _makeElementalActor(a) {
    const group = new THREE.Group();
    const H = actorHeightM(a);
    const ref = ACTOR_RIG_REF_M;
    group.scale.setScalar(H / ref);
    const t = a.template || 'fire_elemental';
    const col = hexColor(a.color || '#ff6a2b');
    const core = new THREE.Group();
    const coreRestY = ref * 0.42;
    core.position.y = coreRestY;

    if (t.includes('fire')) {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.12, 10, 8),
        new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.65 }),
      );
      core.add(orb);
      for (let i = 0; i < 4; i++) {
        const flame = new THREE.Mesh(
          new THREE.ConeGeometry(ref * 0.09, ref * 0.38, 5),
          new THREE.MeshLambertMaterial({ color: col, emissive: '#ffb347', emissiveIntensity: 0.4 }),
        );
        const ang = (i / 4) * Math.PI * 2;
        flame.position.set(Math.cos(ang) * ref * 0.16, ref * 0.22, Math.sin(ang) * ref * 0.16);
        core.add(flame);
      }
      group.userData.spin = 1.6;
    } else if (t.includes('water')) {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.2, 12, 10),
        new THREE.MeshLambertMaterial({ color: col, emissive: '#8fd0ff', emissiveIntensity: 0.25, transparent: true, opacity: 0.88 }),
      );
      core.add(orb);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(ref * 0.26, ref * 0.04, 6, 16),
        new THREE.MeshLambertMaterial({ color: '#8fd0ff' }),
      );
      ring.rotation.x = Math.PI / 2;
      core.add(ring);
      group.userData.spin = 0.7;
    } else {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(ref * 0.16, 10, 8),
        new THREE.MeshLambertMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, transparent: true, opacity: 0.75 }),
      );
      core.add(orb);
      for (let i = 0; i < 3; i++) {
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(ref * 0.1, 8, 6),
          new THREE.MeshLambertMaterial({ color: col, transparent: true, opacity: 0.5 }),
        );
        puff.position.set((i - 1) * ref * 0.18, ref * 0.2, 0);
        core.add(puff);
      }
      group.userData.spin = 1.1;
    }
    group.add(core);
    const barY = ref * 0.98;
    this._attachActorBasics(group, a, core.children[0], null, barY);
    group.userData.core = core;
    group.userData.coreRestY = coreRestY;
    group.userData.modelKind = 'elemental';
    return group;
  },
};
