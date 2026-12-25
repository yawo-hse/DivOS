// =============================================================
// DivOS — процедурные текстуры сцены (небо-панорама, вода, земля,
// рельеф, горы, облака, камень, дерево, листва, нефть). Вынесено из
// js/view3d.js (экстракция монолита): чистые генераторы canvas → THREE,
// кэш — this._textures вида. Подмешиваются в BoardView.prototype
// (Object.assign) — имена методов и вызовы this._makeXTexture() прежние.
// =============================================================

import * as THREE from './vendor/three.module.js';

export const textureMethods = {
  _makePanoramaTexture() {
    if (this._textures.sky) return this._textures.sky;
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    const ctx = c.getContext('2d');

    // Небо: от глубокого сапфирового зенита к тёплому золотистому горизонту и водной глади
    const skyGrad = ctx.createLinearGradient(0, 0, 0, 512);
    skyGrad.addColorStop(0.0, '#1d4e86');
    skyGrad.addColorStop(0.22, '#4d8ec4');
    skyGrad.addColorStop(0.42, '#9fd4f2');
    skyGrad.addColorStop(0.52, '#f2d2a8');
    skyGrad.addColorStop(0.58, '#6eb0d4');
    skyGrad.addColorStop(0.74, '#3d86b8');
    skyGrad.addColorStop(1.0, '#2f74a8');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, 1024, 512);

    // Солнце / закатный диск
    const sunGrad = ctx.createRadialGradient(260, 232, 6, 260, 232, 90);
    sunGrad.addColorStop(0, 'rgba(255, 244, 210, 0.95)');
    sunGrad.addColorStop(0.3, 'rgba(255, 198, 130, 0.45)');
    sunGrad.addColorStop(1, 'rgba(255, 198, 130, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(150, 130, 220, 220);

    // Облака в верхнем небе
    for (let i = 0; i < 24; i++) {
      const cx = (i * 97) % 1024;
      const cy = 95 + ((i * 53) % 120);
      const rx = 50 + (i % 4) * 28;
      const ry = 12 + (i % 3) * 6;
      const cg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
      cg.addColorStop(0, 'rgba(255, 246, 238, 0.45)');
      cg.addColorStop(1, 'rgba(255, 246, 238, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Дальние горные хребты
    const drawRange = (baseY, amp, step, fill, snow) => {
      ctx.beginPath();
      ctx.moveTo(0, baseY + 80);
      for (let x = 0; x <= 1024; x += step) {
        const y = baseY - Math.abs(Math.sin(x * 0.015 + baseY) * amp + Math.cos(x * 0.037) * amp * 0.45);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(1024, baseY + 80);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (snow) {
        ctx.fillStyle = 'rgba(235, 244, 255, 0.55)';
        for (let x = step; x < 1024; x += step * 2) {
          const py = baseY - Math.abs(Math.sin(x * 0.015 + baseY) * amp + Math.cos(x * 0.037) * amp * 0.45);
          ctx.beginPath();
          ctx.moveTo(x, py);
          ctx.lineTo(x - 14, py + 18);
          ctx.lineTo(x + 14, py + 18);
          ctx.closePath();
          ctx.fill();
        }
      }
    };
    drawRange(272, 52, 24, '#415b7c', true);
    drawRange(284, 34, 18, '#2b425e', false);

    // Блики воды и водные массивы ниже горизонта
    for (let i = 0; i < 90; i++) {
      const wx = (i * 131) % 1024;
      const wy = 305 + ((i * 29) % 160);
      ctx.fillStyle = 'rgba(195, 226, 255, 0.16)';
      ctx.fillRect(wx, wy, 28 + (i % 5) * 14, 2);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.sky = tex;
    return tex;
  },

  _makeWaterTexture() {
    if (this._textures.water) return this._textures.water;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    g.addColorStop(0, '#3f97c9');
    g.addColorStop(0.5, '#2f7eb4');
    g.addColorStop(1, '#4aa6d4');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 48; i++) {
      const x = (i * 41) % 256;
      const y = (i * 67) % 256;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(214, 240, 255, 0.38)' : 'rgba(18, 70, 110, 0.16)';
      ctx.beginPath();
      ctx.ellipse(x, y, 22 + (i % 4) * 10, 3.5, i * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.water = tex;
    return tex;
  },

  _makeGroundTexture() {
    if (this._textures.ground) return this._textures.ground;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#6d8a48';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 90; i++) {
      const x = (i * 47) % 256;
      const y = (i * 83) % 256;
      ctx.fillStyle = i % 4 === 0 ? 'rgba(92, 74, 42, 0.28)' : 'rgba(186, 214, 120, 0.22)';
      ctx.beginPath();
      ctx.ellipse(x, y, 10 + (i % 5) * 6, 6 + (i % 3) * 3, i * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(18, 18);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.ground = tex;
    return tex;
  },

  /** Мелкая трава и песок без крупных пятен — иначе они читаются как круги в лужах. */
  _makeTerrainTexture() {
    if (this._textures.terrain) return this._textures.terrain;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#6a8448';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const x = (i * 47) % 256;
      const y = (i * 83) % 256;
      const sand = i % 11 === 0;
      ctx.fillStyle = sand ? 'rgba(176, 148, 96, 0.35)' : `rgba(${70 + (i % 5) * 8}, ${110 + (i % 7) * 4}, 48, 0.28)`;
      ctx.fillRect(x, y, 2, 2);
    }
    for (let g = 0; g < 220; g++) {
      const px = (g * 19) % 256;
      const py = (g * 29) % 256;
      ctx.strokeStyle = `rgba(${46 + (g % 4) * 10}, ${96 + (g % 5) * 6}, 40, 0.4)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.sin(g) * 3, py - 4);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.terrain = tex;
    return tex;
  },

  _makeMountainSpriteTexture() {
    if (this._textures.ridge) return this._textures.ridge;
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d');
    // Задний горный силуэт
    ctx.beginPath();
    ctx.moveTo(0, 210);
    ctx.lineTo(75, 110);
    ctx.lineTo(145, 165);
    ctx.lineTo(245, 52);
    ctx.lineTo(340, 145);
    ctx.lineTo(425, 86);
    ctx.lineTo(512, 210);
    ctx.closePath();
    const g1 = ctx.createLinearGradient(0, 50, 0, 210);
    g1.addColorStop(0, '#5a789d');
    g1.addColorStop(1, '#294462');
    ctx.fillStyle = g1;
    ctx.fill();

    // Снежная вершина
    ctx.fillStyle = 'rgba(236, 245, 255, 0.85)';
    ctx.beginPath();
    ctx.moveTo(245, 52);
    ctx.lineTo(212, 95);
    ctx.lineTo(242, 88);
    ctx.lineTo(278, 96);
    ctx.closePath();
    ctx.fill();

    // Водное отражение/береговая дымка у подножия гор
    const waterG = ctx.createLinearGradient(0, 198, 0, 256);
    waterG.addColorStop(0, 'rgba(65, 125, 175, 0.85)');
    waterG.addColorStop(1, 'rgba(40, 95, 140, 0)');
    ctx.fillStyle = waterG;
    ctx.fillRect(0, 198, 512, 58);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.ridge = tex;
    return tex;
  },

  _makeCloudSpriteTexture() {
    if (this._textures.cloud) return this._textures.cloud;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d');
    const blobs = [[85, 68, 48], [130, 52, 56], [176, 68, 44], [125, 76, 62]];
    for (const [bx, by, br] of blobs) {
      const g = ctx.createRadialGradient(bx, by, 6, bx, by, br);
      g.addColorStop(0, 'rgba(244, 249, 255, 0.72)');
      g.addColorStop(1, 'rgba(244, 249, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.cloud = tex;
    return tex;
  },

  _makeStoneTexture() {
    if (this._textures.stone) return this._textures.stone;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#4e5560';
    ctx.fillRect(0, 0, 128, 128);
    // Каменная кладка замка: светлые блоки и тёмный шов
    const rows = 4;
    const rh = 128 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * 32;
      for (let col = -1; col < 3; col++) {
        const bx = col * 64 + offset;
        const by = r * rh;
        const shade = ((r * 7 + col * 13) & 3) * 10;
        ctx.fillStyle = `rgb(${168 + shade}, ${174 + shade}, ${184 + shade})`;
        ctx.fillRect(bx + 3, by + 3, 58, rh - 6);
        if ((r + col) % 3 === 0) {
          ctx.fillStyle = 'rgba(62, 92, 58, 0.28)';
          ctx.fillRect(bx + 8, by + rh - 11, 18, 5);
        }
      }
    }
    ctx.strokeStyle = '#3a404a';
    ctx.lineWidth = 3;
    for (let r = 0; r <= rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(128, r * rh);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.stone = tex;
    return tex;
  },

  // Дерево для ящиков и бочек: волокна, узлы, тёмные швы.
  _makeWoodTexture() {
    if (this._textures.wood) return this._textures.wood;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#8a5a30';
    ctx.fillRect(0, 0, 128, 128);
    // Волокна
    for (let i = 0; i < 140; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const len = 10 + Math.random() * 40;
      const ang = (Math.random() - 0.5) * 0.5;
      ctx.strokeStyle = `rgba(${60 + Math.random() * 30}, ${36 + Math.random() * 20}, ${16 + Math.random() * 14}, ${0.18 + Math.random() * 0.25})`;
      ctx.lineWidth = 0.6 + Math.random() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
    // Доски: светлые полосы и тёмные швы
    ctx.fillStyle = 'rgba(150, 96, 50, 0.35)';
    ctx.fillRect(0, 31, 128, 2);
    ctx.fillRect(0, 64, 128, 2);
    ctx.fillRect(0, 97, 128, 2);
    ctx.fillStyle = 'rgba(50, 30, 14, 0.5)';
    ctx.fillRect(0, 33, 128, 1);
    ctx.fillRect(0, 66, 128, 1);
    ctx.fillRect(0, 99, 128, 1);
    // Узлы
    for (let i = 0; i < 4; i++) {
      const kx = 16 + Math.random() * 96;
      const ky = 16 + Math.random() * 96;
      const g = ctx.createRadialGradient(kx, ky, 2, kx, ky, 7);
      g.addColorStop(0, 'rgba(40, 24, 12, 0.8)');
      g.addColorStop(1, 'rgba(40, 24, 12, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(kx, ky, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.wood = tex;
    return tex;
  },

  // Листва куста: зелёный шум с пятнами светлых и тёмных листьев.
  _makeFoliageTexture() {
    if (this._textures.foliage) return this._textures.foliage;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#3c5a2a';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 220; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 128;
      const r = 3 + Math.random() * 9;
      const dark = Math.random() < 0.5;
      ctx.fillStyle = dark
        ? `rgba(${28 + Math.random() * 20}, ${60 + Math.random() * 30}, ${24 + Math.random() * 20}, 0.6)`
        : `rgba(${120 + Math.random() * 60}, ${170 + Math.random() * 50}, ${70 + Math.random() * 40}, 0.5)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Повисшие тени
    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = `rgba(20, 40, 18, ${0.1 + Math.random() * 0.15})`;
      ctx.beginPath();
      ctx.ellipse(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 10, 3, Math.random(), 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.foliage = tex;
    return tex;
  },

  // Нефть: тёмная гладкая поверхность с радужным блеском и разводами.
  _makeOilTexture() {
    if (this._textures.oil) return this._textures.oil;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1a1a22';
    ctx.fillRect(0, 0, 128, 128);
    // Радужные разводы
    const sheens = ['rgba(120,90,160,0.25)', 'rgba(60,120,170,0.22)', 'rgba(170,120,60,0.2)', 'rgba(90,160,120,0.18)'];
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = sheens[i % sheens.length];
      ctx.beginPath();
      ctx.ellipse(Math.random() * 128, Math.random() * 128, 14 + Math.random() * 22, 4 + Math.random() * 8, Math.random() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Тёмные пятна
    for (let i = 0; i < 18; i++) {
      const g = ctx.createRadialGradient(Math.random() * 128, Math.random() * 128, 1, Math.random() * 128, Math.random() * 128, 10);
      g.addColorStop(0, 'rgba(0,0,0,0.5)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(Math.random() * 128, Math.random() * 128, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this._textures.oil = tex;
    return tex;
  },
};
