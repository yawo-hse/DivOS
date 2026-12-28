// Headless-окружение для живого bridge.js: минимальные DOM/Canvas/window и
// dotnet-мок. Позволяет проверять init/meta/state/события без браузера.
const noop = () => {};
const ctx2d = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'measureText' ? () => ({ width: 1 })
    : (k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) })
      : (/^create/.test(String(k)) ? () => ({ addColorStop: noop }) : noop)))),
  set: (t, k, v) => { t[k] = v; return true; },
});

const VOID = new Set(['input', 'br', 'img', 'meta', 'hr', 'link']);
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function makeClassList(el) {
  const set = new Set();
  return {
    add(...a) { a.forEach((c) => c && set.add(c)); },
    remove(...a) { a.forEach((c) => set.delete(c)); },
    toggle(c, on) { if (on === undefined) on = !set.has(c); if (on) set.add(c); else set.delete(c); return on; },
    contains(c) { return set.has(c); },
    _set: set,
  };
}

export class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.id = '';
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this._attrs = {};
    this._text = '';
    this._listeners = [];
    this.clientWidth = 800;
    this.clientHeight = 600;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.classList = makeClassList(this);
    this._inner = '';
  }
  get className() { return [...this.classList._set].join(' '); }
  set className(v) {
    this.classList._set.clear();
    String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c));
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); this.children = []; this._inner = ''; }
  get innerHTML() { return this._inner; }
  set innerHTML(v) { this._inner = String(v); parseInto(this, this._inner); }
  addEventListener(type, fn, opts) {
    const l = { el: this, type, fn, signal: opts?.signal || null };
    this._listeners.push(l);
    listeners.push(l);
    return l;
  }
  removeEventListener() {}
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  remove() { this.parentNode?.removeChild(this); }
  getContext(kind) { return kind === '2d' ? ctx2d : null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  closest() { return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) { return matchAll(this, sel); }
  dispatch(type, ev = {}) {
    for (const l of [...this._listeners]) {
      if (l.type !== type || l.signal?.aborted) continue;
      l.fn({ preventDefault: noop, currentTarget: this, target: ev.target ?? this, ...ev });
    }
  }
}

const listeners = [];
function parseAttrs(str) {
  const out = {};
  for (const m of str.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    if (m[1]) out[m[1]] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}
function applyAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    el._attrs[k] = v;
    if (k === 'id') el.id = v;
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = true;
    else if (k === 'hidden') el.hidden = true;
    else if (k.startsWith('data-')) {
      const key = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      el.dataset[key] = v;
    }
  }
}
function parseInto(root, html) {
  root.children = [];
  const stack = [root];
  const token = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  for (const m of html.matchAll(token)) {
    const top = stack.at(-1);
    if (m[4]) { if (m[4].trim()) top._text += m[4]; continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === tag.toUpperCase()) { stack.length = i; break; }
      }
      continue;
    }
    const el = new El(tag);
    applyAttrs(el, parseAttrs(m[3] || ''));
    top.appendChild(el);
    if (!VOID.has(tag) && !m[3].trim().endsWith('/')) stack.push(el);
  }
}
function matchPart(el, part) {
  let s = part;
  const tag = s.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
  if (tag) { if (el.tagName !== tag[1].toUpperCase()) return false; s = s.slice(tag[1].length); }
  for (const m of s.matchAll(/([#.])([^#.[\]]+)|\[([^\]]+)\]/g)) {
    if (m[1] === '#' && el.id !== m[2]) return false;
    if (m[1] === '.' && !el.classList.contains(m[2])) return false;
    if (m[3]) {
      const [k, v] = m[3].split('=').map((x) => x.trim().replace(/^"|"$/g, ''));
      if (!(k in el._attrs)) return false;
      if (v !== undefined && el._attrs[k] !== v) return false;
    }
  }
  return true;
}
function walk(root, out = []) {
  for (const c of root.children) { out.push(c); walk(c, out); }
  return out;
}
function matchAll(root, sel) {
  const parts = sel.trim().split(/\s+/);
  const all = walk(root);
  return all.filter((el) => {
    if (!matchPart(el, parts.at(-1))) return false;
    let cur = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && cur !== root && !matchPart(cur, parts[i])) cur = cur.parentNode;
      if (!cur || cur === root) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}

/** Установить глобальные DOM-заглушки (один раз на процесс). */
export function installDom() {
  const body = new El('body');
  const doc = {
    body,
    activeElement: null,
    visibilityState: 'visible',
    _listeners: [],
    addEventListener(type, fn, opts) {
      const l = { el: doc, type, fn, signal: opts?.signal || null };
      doc._listeners.push(l);
      listeners.push(l);
      return l;
    },
    removeEventListener() {},
    createElement(tag) { return new El(tag); },
    getElementById(id) { return walk(body).find((e) => e.id === id) || null; },
    querySelector(sel) { return matchAll(body, sel)[0] || null; },
    querySelectorAll(sel) { return matchAll(body, sel); },
  };
  const win = {
    devicePixelRatio: 1,
    _listeners: [],
    addEventListener(type, fn, opts) {
      const l = { el: win, type, fn, signal: opts?.signal || null };
      win._listeners.push(l);
      listeners.push(l);
      return l;
    },
    removeEventListener() {},
  };
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.localStorage = { getItem: () => null, setItem: noop };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = noop;
  return { doc, win, body };
}

export const envListeners = listeners;

function targetDispatch(el, type, ev = {}) {
  for (const l of [...el._listeners]) {
    if (l.type !== type || l.signal?.aborted) continue;
    l.fn({ preventDefault: noop, currentTarget: el, target: ev.target ?? el, ...ev });
  }
}

/** Создать контейнер #gameRoot и dotnet-мок, вернуть окружение. */
export function makeHost(id = 'gameRoot') {
  const { doc, win } = installDom();
  doc.dispatch = (type, ev) => targetDispatch(doc, type, ev);
  win.dispatch = (type, ev) => targetDispatch(win, type, ev);
  const host = doc.createElement('div');
  host.id = id;
  doc.body.appendChild(host);
  const calls = [];
  const dotnet = {
    calls,
    handlers: {},
    invokeMethod(name, ...args) {
      calls.push({ name, args, sync: true });
      return this.handlers[name]?.(...args) ?? null;
    },
    invokeMethodAsync(name, ...args) {
      calls.push({ name, args, sync: false });
      return Promise.resolve(this.handlers[name]?.(...args) ?? undefined);
    },
  };
  return { doc, win, host, dotnet, calls };
}

/** Поднять живой bridge.js на makeHost (один раз на процесс). */
export async function bootBridge({ id = 'gameRoot', meta = null } = {}) {
  const env = makeHost(id);
  globalThis.performance = { now: () => 42 };
  const bridge = await import('../csharp/DivOS.Web/wwwroot/js/bridge.js');
  if (meta) bridge.meta(meta);
  bridge.init(id, env.dotnet);
  return { ...env, bridge, ui: env.win.__divos.ui };
}

/** Минимальная полная клетка + актёр-герой для снимков state(). */
export function cellDto(x, y, o = {}) {
  return { x, y, id: 0, hp: 10, destroyed: false, oid: 0, elevM: 0, cut: false, field: null, ...o };
}

export function heroDto(o = {}) {
  return {
    id: 1, name: 'Герой', x: 1, y: 1, hp: 10, maxHp: 10, mp: 5, maxMp: 5, level: 1, xp: 0,
    str: 2, dex: 2, int: 2, armor: 0, ap: 3, movePerAp: 4, team: 'player', isPlayer: true,
    template: 'warrior', color: '#fff', spells: [], ...o,
  };
}
