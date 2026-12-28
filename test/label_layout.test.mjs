// Подпись над курсором: холст по ширине текста, перенос по разделителям,
// без горизонтальной обрезки. Поведение _textSprite/_syncLabel — headless.
import * as THREE from '../js/vendor/three.module.js';
import { layoutLabel } from '../js/labelLayout.js';
import { BoardView } from '../js/view3d.js';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};
const measure = (s) => [...s].length * 20; // моноширинная мерка: 20 px/символ

console.log('Л1) короткая строка — одна, холст по ширине текста');
{
  const L = layoutLabel('Пол', measure, { maxW: 900, pad: 12 });
  check('одна строка', L.lines.length === 1 && L.lines[0] === 'Пол');
  check('ширина холста = текст + поля', L.width === 60 + 24, String(L.width));
}
console.log('Л2) длинная строка — без обрезки: всё влезает в холст');
{
  const text = 'Пол · ✔ Огненный шар → Гоблин, Лучник';
  const L = layoutLabel(text, measure, { maxW: 2000, pad: 12 });
  check('одна строка при большом maxW', L.lines.length === 1);
  check('холст шире текста', L.width >= measure(text) + 24, `${L.width} vs ${measure(text)}`);
}
console.log('Л3) перенос по разделителям, ни одна строка не шире maxW');
{
  const text = 'Каменный пол (высота 0.4 м) · ✔ Цепная молния → Гоблин, Лучник, Брут, Слизень';
  const L = layoutLabel(text, measure, { maxW: 600, pad: 12 });
  check('несколько строк', L.lines.length >= 2, String(L.lines.length));
  check('все строки ≤ maxW', L.lines.every((l) => measure(l) <= 600), L.lines.map((l) => measure(l)).join(','));
  check('текст не потерян', L.lines.join(' ').replace(/\s+/g, ' ') === text.replace(/\s+/g, ' '));
  check('первый перенос — по « · »', L.lines[0].endsWith('·') || L.lines[1].startsWith('·') || L.lines[0] === 'Каменный пол (высота 0.4 м) ·', L.lines[0]);
  check('высота холста растёт со строками', L.height > layoutLabel('x', measure, { maxW: 600, pad: 12 }).height);
}
console.log('Л4) неделимое слово длиннее maxW — холст шире, а не обрезка');
{
  const w = 'Сверхдлинноесловобезпробелов', L = layoutLabel(w, measure, { maxW: 200, pad: 12 });
  check('одна строка, холст вмещает слово', L.lines.length === 1 && L.width >= measure(w) + 24);
}
console.log('Л5) поведение view3d: _textSprite и подпись курсора');
{
  const empty = layoutLabel('', measure, {});
  check('пустая строка: нет строк, холст ненулевой', empty.lines.length === 0 && empty.width > 0 && empty.height > 0);
  const drawn = [];
  const ctx = {
    measureText: (s) => ({ width: measure(s) }),
    clearRect() {}, strokeText(t, x, y) { drawn.push([t, x, y]); }, fillText(t, x, y) { drawn.push([t, x, y]); },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  globalThis.document = { createElement: (tag) => (tag === 'canvas' ? canvas : null) };
  const text = 'Пол · ✔ Огненный шар → Гоблин, Лучник';
  const sprite = BoardView.prototype._textSprite.call({}, text, '#ffffff');
  check('холст по ширине текста, а не 256, текст отрисован целиком',
    canvas.width === measure(text) + 24 && canvas.width > 256 && drawn.some(([t]) => t === text));
  check('масштаб спрайта сохраняет плотность px/м',
    Math.abs(sprite.scale.x - canvas.width / (256 / 0.9)) < 1e-6 && Math.abs(sprite.scale.y - canvas.height / (84 / 0.45)) < 1e-6);
  // Подпись курсора: динамический холст с maxW=960 и плотностью 256/1.6 × 84/0.5.
  canvas.width = 0; canvas.height = 0; drawn.length = 0;
  const view = Object.create(BoardView.prototype);
  Object.assign(view, { scene: new THREE.Scene(), _label: null, labelAtTileCenter: false });
  view.world = { w: 5, h: 5, get: () => ({ elevM: 0, tile: { id: 0 } }) };
  view._syncLabel(text, { x: 1, y: 1, fx: 1, fy: 1, kind: 'ground', pickDirect: false }, null, 0.1, []);
  const label = view._label;
  check('_syncLabel создаёт подпись и ставит в сцену', !!label && view.scene.children.includes(label) && label.visible === true);
  check('длинная подпись не обрезана: шире 1.6 м, плотность 256/1.6 × 84/0.5',
    label.scale.x > 1.6 && canvas.width > 256
    && Math.abs(label.scale.x - canvas.width / (256 / 1.6)) < 1e-6 && Math.abs(label.scale.y - canvas.height / (84 / 0.5)) < 1e-6,
    `width=${canvas.width} scale.x=${label.scale.x.toFixed(2)}`);
}
console.log(failed ? `\n✖ РАСКЛАДКА ПОДПИСИ ПРОВАЛЕНА: ${failed}` : '\nРАСКЛАДКА ПОДПИСИ ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
