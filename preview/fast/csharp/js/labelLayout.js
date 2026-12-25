// =============================================================
// DivOS — раскладка текстовой подписи (подпись над курсором, всплывающие
// числа) без горизонтальной обрезки: холст по ширине текста, длинные строки
// переносятся по разделителям. Чистая функция (мерка текста снаружи) —
// тестируется в Node (test/label_layout.test.mjs).
// =============================================================

/**
 * @param {string} text
 * @param {(s: string) => number} measure — ширина строки в px
 * @param {{maxW?: number, pad?: number, lineH?: number, padY?: number}} opts
 * @returns {{lines: string[], width: number, height: number, lineH: number, padX: number, padY: number}}
 */
export function layoutLabel(text, measure, opts = {}) {
  const maxW = opts.maxW ?? Infinity;
  const padX = opts.pad ?? 12;
  const lineH = opts.lineH ?? 44;
  const padY = opts.padY ?? 20;
  const src = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!src) return { lines: [], width: 2 * padX + 2, height: 2 * padY + 2, lineH, padX, padY };
  // Токены: разделитель остаётся в конце куска («Пол ·», «шар →», «Гоблин,»),
  // затем — пробелы как запасной вариант.
  const words = src.split(' ');
  const lines = [];
  let cur = '';
  // Приоритет: строку рвём после слова-разделителя, если он есть в строке.
  const isBreak = (w) => w === '·' || w === '→' || /[,;:]$/.test(w);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || measure(next) <= maxW) { cur = next; continue; }
    // Не влезает: откатываемся к последнему разделителю в текущей строке.
    const parts = cur.split(' ');
    let cut = -1;
    for (let k = parts.length - 1; k > 0; k--) if (isBreak(parts[k])) { cut = k; break; }
    if (cut > 0 && cut < parts.length - 1) {
      lines.push(parts.slice(0, cut + 1).join(' '));
      cur = `${parts.slice(cut + 1).join(' ')} ${w}`;
      // Остаток с новым словом всё ещё может не влезть — рвём по пробелу.
      if (measure(cur) > maxW) { lines.push(parts.slice(cut + 1).join(' ')); cur = w; }
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  const textW = Math.max(...lines.map((l) => measure(l)));
  return {
    lines,
    width: Math.ceil(textW + 2 * padX),
    height: Math.ceil(lines.length * lineH + 2 * padY),
    lineH, padX, padY,
  };
}
