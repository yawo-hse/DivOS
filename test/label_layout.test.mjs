// =============================================================
// Подпись над курсором: без горизонтальной обрезки.
// Регресс: _textSprite рисовал на холсте фиксированной ширины 256 px шрифтом
// 36 px — всё длиннее ~12 символов («✔ Огненный шар → Гоблин, Лучник»)
// резалось по краям. Контракт: холст по ширине текста, длинные строки
// переносятся по разделителям (« · », « → », «, », пробел), ни одна строка
// не шире maxW (кроме неделимого слова — тогда холст шире), масштаб спрайта
// сохраняет прежнюю плотность пикселей (короткие подписи — как раньше).
// =============================================================
import { readFileSync } from 'node:fs';
import { layoutLabel } from '../js/labelLayout.js';
import { view3dSource } from './view3d_source.mjs';

let failed = 0;
const check = (name, cond, note = '') => {
  if (!cond) failed++;
  console.log(`${cond ? '✔' : '✖'} ${name}${note ? ` (${note})` : ''}`);
};
// Моноширинная мерка: 20 px на символ.
const measure = (s) => [...s].length * 20;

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
  check('текст не потерян (склейка = исходник без лишних пробелов)',
    L.lines.join(' ').replace(/\s+/g, ' ') === text.replace(/\s+/g, ' '));
  check('первый перенос — по « · »', L.lines[0].endsWith('·') || L.lines[1].startsWith('·') || L.lines[0] === 'Каменный пол (высота 0.4 м) ·', L.lines[0]);
  check('высота холста растёт со строками', L.height > layoutLabel('x', measure, { maxW: 600, pad: 12 }).height);
}

console.log('Л4) неделимое слово длиннее maxW — холст шире, а не обрезка');
{
  const word = 'Сверхдлинноесловобезпробелов';
  const L = layoutLabel(word, measure, { maxW: 200, pad: 12 });
  check('одна строка', L.lines.length === 1);
  check('холст вмещает слово', L.width >= measure(word) + 24);
}

console.log('Л5) пустая строка безопасна');
{
  const L = layoutLabel('', measure, {});
  check('нет строк, холст ненулевой', L.lines.length === 0 && L.width > 0 && L.height > 0);
}

console.log('Л6) контракт view3d: _textSprite через layoutLabel, нет фиксированных 256');
{
  const src = view3dSource();
  const i = src.indexOf('  _textSprite(');
  const body = src.slice(i, src.indexOf('\n  }\n', i));
  check('_textSprite зовёт layoutLabel', /layoutLabel\(/.test(body));
  check('нет canvas.width = 256', !/canvas\.width\s*=\s*256/.test(body));
  check('подпись курсора не перетирает масштаб фиксированными 1.6×0.5', !/this\._label\.scale\.set\(1\.6,\s*0\.5/.test(src));
}

console.log(failed ? `\n✖ РАСКЛАДКА ПОДПИСИ ПРОВАЛЕНА: ${failed}` : '\nРАСКЛАДКА ПОДПИСИ ПРОЙДЕНА ✔');
process.exit(failed ? 1 : 0);
