import { GM_addStyle } from '$';
import { Reader } from './features/reader';
import { button } from './features/tree';
import { parseRoute } from './github/context';
import { findNativeRoot, takeResume, type Resume } from './github/native';
import styles from './review.css?inline';

declare const __GHIR_PRIVATE_ORIGIN__: string;

function start(): void {
  if (__GHIR_PRIVATE_ORIGIN__ && location.origin !== __GHIR_PRIVATE_ORIGIN__) return;
  const html = document.documentElement;
  if (html.hasAttribute('data-ghir-initialized')) return;
  html.setAttribute('data-ghir-initialized', '');

  let reader: Reader | undefined;
  let currentKey: string | undefined;
  let currentRoot: HTMLElement | null = null;
  let styled = false;
  let scheduled = false;

  const close = () => {
    reader?.destroy();
    reader = undefined;
    entry.hidden = false;
    entry.focus({ preventScroll: true });
  };
  const open = (resume?: Resume) => {
    const context = parseRoute(new URL(location.href));
    if (!context || reader) return;
    try {
      reader = new Reader(findNativeRoot(), context, close, resume);
      entry.hidden = true;
      reader.mount();
    } catch (error) {
      close();
      console.warn('GitHub Immersive Review failed to open', error);
    }
  };
  const entry = button('沉浸阅读', () => open());
  entry.className = 'gir-entry';

  function sync(): void {
    const context = parseRoute(new URL(location.href));
    const root = context ? findNativeRoot() : null;
    if (reader && (context?.key !== currentKey || root !== currentRoot)) close();
    const changed = context?.key !== currentKey;
    currentKey = context?.key;
    currentRoot = root;
    if (!context) {
      entry.remove();
      return;
    }
    if (!styled) {
      if (GM_addStyle) GM_addStyle(styles);
      else {
        const link = document.createElement('style');
        link.textContent = styles;
        document.head.append(link);
      }
      styled = true;
    }
    if (!entry.isConnected) document.body.append(entry);
    if (changed) {
      const resume = takeResume(context);
      if (resume) open(resume);
    }
  }

  function schedule(): void {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  }
  new MutationObserver(schedule).observe(html, { childList: true, subtree: true });
  document.addEventListener('turbo:load', schedule);
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener('currententrychange', schedule);
  window.addEventListener('popstate', schedule);
  sync();
}

start();
