// =============================================================
// DivOS — UI редактора карты (DOM-оверлей над игрой).
// Логика карты живёт в mapEditor.js (чистый, тестируемый в Node),
// здесь только отрисовка сетки, палитра и события мыши.
// Открытие: openMapEditor({ onStart(mapData) }).
// =============================================================
import { MapData, TILE_CHARS, validateMap } from './mapEditor.js';

/** Подписи и цвета тайлов (палитра редактора). */
const TILE_LABELS = {
  '.': { name: 'Пол', color: '#6b7a52' },
  '#': { name: 'Стена', color: '#6b6f78' },
  '~': { name: 'Вода', color: '#1c5fa8' },
  'o': { name: 'Нефть', color: '#33333c' },
  'c': { name: 'Ящик', color: '#a9793f' },
  'b': { name: 'Бочка', color: '#7a5230' },
  '*': { name: 'Куст', color: '#3c5a2a' },
  'i': { name: 'Лёд', color: '#bfe8ff' },
  '=': { name: 'Мост', color: '#8a6a3a' },
  '^': { name: 'Кристалл', color: '#7a5cc4' },
};

/** Шаблоны врагов: подпись и цвет бейджа. */
const ENEMY_LABELS = {
  goblin: { name: 'Гоблин', short: 'Г', color: '#7fae4a' },
  archer: { name: 'Стрелок', short: 'С', color: '#b07a3a' },
  brute: { name: 'Дикарь', short: 'Д', color: '#c05050' },
  mage_foe: { name: 'Чернокнижник', short: 'Ч', color: '#a06ad0' },
  slime: { name: 'Слизень', short: 'Сл', color: '#3a8a5a' },
};

const STORAGE_KEY = 'divos_custom_map';

const CELL = 26; // px, размер клетки в сетке редактора

/**
 * Открывает полноэкранный редактор карты.
 * @param {Object} opts
 * @param {(mapData: MapData) => void} opts.onStart — запуск игры на карте.
 */
export function openMapEditor({ onStart }) {
  // Карта: из localStorage, если там уже что-то сохранено.
  let map = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) map = MapData.deserialize(raw);
  } catch { /* битый сейв — начнём с чистой */ }
  if (!map || !map.rows?.length) map = new MapData(20, 14);

  const tool = { kind: 'tile', value: '.' };
  let painting = false;
  let errorText = '';

  const root = document.createElement('div');
  root.className = 'maped-overlay';
  root.innerHTML = `
    <div class="maped-panel">
      <div class="maped-head">
        <span class="maped-title">Редактор карты</span>
        <span class="maped-hint">ЛКМ — рисовать · размер: ширина <input class="maped-w" type="number" min="10" max="30" value="${map.w}"> × высота <input class="maped-h" type="number" min="10" max="30" value="${map.h}"></span>
        <button class="maped-btn maped-close" title="Закрыть (Esc)">✕</button>
      </div>
      <div class="maped-body">
        <div class="maped-palette">
          <div class="maped-pal-title">Тайлы</div>
          <div class="maped-pal-tiles"></div>
          <div class="maped-pal-title">Спавны</div>
          <div class="maped-pal-spawns"></div>
        </div>
        <div class="maped-grid-wrap"><div class="maped-grid"></div></div>
      </div>
      <div class="maped-foot">
        <span class="maped-errors"></span>
        <span class="maped-flex"></span>
        <button class="maped-btn maped-clear">Очистить</button>
        <button class="maped-btn primary maped-play">▶ Играть на этой карте</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  const grid = root.querySelector('.maped-grid');
  const tilesPal = root.querySelector('.maped-pal-tiles');
  const spawnsPal = root.querySelector('.maped-pal-spawns');
  const errBox = root.querySelector('.maped-errors');
  const wInput = root.querySelector('.maped-w');
  const hInput = root.querySelector('.maped-h');

  const close = () => {
    document.removeEventListener('keydown', onKey);
    root.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('.maped-close').onclick = close;

  // Палитра: тайлы
  for (const ch of TILE_CHARS) {
    const b = document.createElement('button');
    b.className = 'maped-swatch';
    b.style.background = TILE_LABELS[ch]?.color || '#555';
    b.title = TILE_LABELS[ch]?.name || ch;
    b.textContent = ch === '.' ? '·' : ch;
    b.onclick = () => { tool.kind = 'tile'; tool.value = ch; refreshPalette(); };
    b.dataset.kind = 'tile';
    b.dataset.value = ch;
    tilesPal.appendChild(b);
  }
  // Спавны: герой + враги
  const heroBtn = document.createElement('button');
  heroBtn.className = 'maped-swatch spawn';
  heroBtn.style.background = '#e8c34a';
  heroBtn.title = 'Точка героя';
  heroBtn.textContent = 'Г';
  heroBtn.dataset.kind = 'hero';
  heroBtn.onclick = () => { tool.kind = 'hero'; refreshPalette(); };
  spawnsPal.appendChild(heroBtn);
  for (const [tpl, info] of Object.entries(ENEMY_LABELS)) {
    const b = document.createElement('button');
    b.className = 'maped-swatch spawn';
    b.style.background = info.color;
    b.title = info.name;
    b.textContent = info.short;
    b.dataset.kind = 'enemy';
    b.dataset.value = tpl;
    b.onclick = () => { tool.kind = 'enemy'; tool.value = tpl; refreshPalette(); };
    spawnsPal.appendChild(b);
  }
  const eraseBtn = document.createElement('button');
  eraseBtn.className = 'maped-swatch spawn';
  eraseBtn.style.background = '#444';
  eraseBtn.title = 'Ластик (убрать спавн)';
  eraseBtn.textContent = '⌫';
  eraseBtn.dataset.kind = 'erase';
  eraseBtn.onclick = () => { tool.kind = 'erase'; refreshPalette(); };
  spawnsPal.appendChild(eraseBtn);

  function refreshPalette() {
    for (const b of root.querySelectorAll('.maped-swatch')) {
      const active = b.dataset.kind === tool.kind
        && (b.dataset.kind === 'tile' || b.dataset.kind === 'enemy' ? b.dataset.value === tool.value : true);
      b.classList.toggle('active', active);
    }
  }

  // Сетка: клетки и бейджи спавнов
  function cellEl(x, y) {
    const d = document.createElement('div');
    d.className = 'maped-cell';
    d.dataset.x = x;
    d.dataset.y = y;
    d.style.width = CELL + 'px';
    d.style.height = CELL + 'px';
    return d;
  }

  function paintAt(x, y) {
    if (tool.kind === 'tile') map.setTile(x, y, tool.value);
    else if (tool.kind === 'hero') map.setHeroSpawn(x, y);
    else if (tool.kind === 'enemy') {
      // один враг на клетку: предыдущий с этой позиции убираем
      map.enemySpawns = map.enemySpawns.filter((s) => s.x !== x || s.y !== y);
      map.addEnemySpawn(tool.value, x, y);
    } else if (tool.kind === 'erase') {
      if (map.heroSpawn && map.heroSpawn.x === x && map.heroSpawn.y === y) map.heroSpawn = null;
      map.enemySpawns = map.enemySpawns.filter((s) => s.x !== x || s.y !== y);
    }
    render();
  }

  grid.onpointerdown = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return; // только ЛКМ
    const c = e.target.closest('.maped-cell');
    if (!c) return;
    painting = true;
    paintAt(+c.dataset.x, +c.dataset.y);
    e.preventDefault();
  };
  grid.onpointerover = (e) => {
    // Красим протяжкой ТОЛЬКО при физически зажатой ЛКМ (e.buttons === 1).
    // Флаг painting сам по себе ненадёжен: pointerup может не дойти до
    // документа (кнопку отпустили вне окна) — кисть «залипала» и продолжала
    // красить клетки с отжатой кнопкой.
    if (e.buttons !== 1) { painting = false; return; }
    const c = e.target.closest('.maped-cell');
    if (c) paintAt(+c.dataset.x, +c.dataset.y);
  };
  grid.onpointerleave = () => { painting = false; };
  document.addEventListener('pointerup', () => { painting = false; });

  function render() {
    grid.style.gridTemplateColumns = `repeat(${map.w}, ${CELL}px)`;
    grid.innerHTML = '';
    const spawnsAt = new Map(); // "x,y" -> badge info
    if (map.heroSpawn) spawnsAt.set(`${map.heroSpawn.x},${map.heroSpawn.y}`, { text: 'Г', color: '#e8c34a' });
    for (const s of map.enemySpawns) {
      spawnsAt.set(`${s.x},${s.y}`, { text: ENEMY_LABELS[s.template]?.short || '?', color: ENEMY_LABELS[s.template]?.color || '#888' });
    }
    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const d = cellEl(x, y);
        d.style.background = TILE_LABELS[map.getTile(x, y)]?.color || '#555';
        const sp = spawnsAt.get(`${x},${y}`);
        if (sp) {
          const badge = document.createElement('span');
          badge.className = 'maped-badge';
          badge.style.background = sp.color;
          badge.textContent = sp.text;
          d.appendChild(badge);
        }
        grid.appendChild(d);
      }
    }
    errBox.textContent = errorText;
    errBox.classList.toggle('bad', !!errorText);
    try { localStorage.setItem(STORAGE_KEY, map.serialize()); } catch { /* приватный режим */ }
  }

  // Размер карты
  const applySize = () => {
    const w = Math.max(10, Math.min(30, +wInput.value || 20));
    const h = Math.max(10, Math.min(30, +hInput.value || 14));
    map.resize(w, h);
    render();
  };
  wInput.onchange = applySize;
  hInput.onchange = applySize;

  root.querySelector('.maped-clear').onclick = () => {
    map = new MapData(map.w, map.h);
    render();
  };

  root.querySelector('.maped-play').onclick = () => {
    const v = validateMap(map);
    if (!v.ok) {
      errorText = v.errors[0];
      render();
      return;
    }
    close();
    onStart(map);
  };

  refreshPalette();
  render();
}

/** Карта, сохранённая при последнем запуске из редактора (или null). */
export function loadSavedCustomMap() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? MapData.deserialize(raw) : null;
  } catch { return null; }
}
