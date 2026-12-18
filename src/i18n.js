import { english } from './english.js';

export function readLanguage(storage) {
  try {
    return (storage ?? globalThis.localStorage)?.getItem('language') === 'en' ? 'en' : 'es';
  } catch { return 'es'; }
}

export let language = readLanguage();

export function t(source) {
  return language === 'en' && Object.hasOwn(english, source) ? english[source] : source;
}

export function setLanguage(next, storage) {
  if (next !== 'es' && next !== 'en') return false;
  try { (storage ?? globalThis.localStorage).setItem('language', next); }
  catch { return false; }
  language = next;
  if (globalThis.document) {
    document.documentElement.lang = next;
    document.dispatchEvent(new Event('languagechange'));
  }
  return true;
}

// Registrar solo el marcado inicial, nunca datos de sesiones ni el contenido de xterm.
export function translateMarkup(root) {
  const bindings = [];
  for (const element of root.querySelectorAll('*')) {
    for (const attr of ['title', 'aria-label', 'placeholder']) {
      const source = element.getAttribute(attr);
      if (source && Object.hasOwn(english, source)) {
        bindings.push(() => element.setAttribute(attr, t(source)));
      }
    }
    for (const node of element.childNodes) {
      if (node.nodeType !== 3) continue;
      const original = node.data;
      const source = original.trim();
      if (source && Object.hasOwn(english, source)) {
        bindings.push(() => { node.data = original.replace(source, t(source)); });
      }
    }
  }
  const refresh = () => bindings.forEach(update => update());
  refresh();
  return refresh;
}
