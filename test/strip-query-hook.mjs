// Node ESM resolve hook: снимает ?v=… (кэш-баст в браузере) и направляет
// импорты `../js/…` из wwwroot/js/bridge.js в живой корневой js/ (как на Pages).
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WWW_JS = path.join(ROOT, 'csharp', 'DivOS.Web', 'wwwroot', 'js');

export async function resolve(specifier, context, nextResolve) {
  const q = typeof specifier === 'string' ? specifier.indexOf('?') : -1;
  const clean = q === -1 ? specifier : specifier.slice(0, q);
  const parent = context.parentURL;
  if (parent && clean.startsWith('../js/')) {
    try {
      if (path.dirname(fileURLToPath(parent)) === WWW_JS) {
        const live = path.resolve(ROOT, 'js', clean.slice('../js/'.length));
        return { url: pathToFileURL(live).href, shortCircuit: true };
      }
    } catch { /* не file URL — обычный resolve ниже */ }
  }
  return nextResolve(clean, context);
}
