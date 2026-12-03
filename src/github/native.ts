import { parseData, record, revisions, type Revisions, type Route } from './context';
import type { ChangedFile } from './model';

export type DiffMode = 'unified' | 'split';

export function findNativeRoot(): HTMLElement | null {
  return document.querySelector<HTMLElement>('diff-layout #files.js-diff-container, #files.js-diff-container, #files.diff-view');
}

export function nativeMode(root: HTMLElement): DiffMode | undefined {
  if (root.querySelector('.file-diff-split')) return 'split';
  if (root.querySelector('.diff-table')) return 'unified';
  const mode = document.querySelector<HTMLMetaElement>('meta[name="diff-view"]')?.content;
  if (mode === 'split' || mode === 'unified') return mode;
}

export function nativeUrl(mode?: DiffMode, file?: ChangedFile): URL {
  const url = new URL(location.href);
  if (mode) url.searchParams.set('diff', mode);
  if (file?.id.startsWith('diff-')) url.hash = file.id;
  return url;
}

export function nativeRevisions(root: HTMLElement, route: Route): Revisions | undefined {
  let pair: Revisions | undefined;
  const links = root.querySelectorAll<HTMLElement>('deferred-diff-lines[data-url], form.js-prose-diff-toggle-form[action]');
  for (const el of links) {
    const location = new URL(el.dataset.url ?? el.getAttribute('action')!, window.location.origin);
    if (location.origin !== window.location.origin || !location.pathname.startsWith('/' + route.repo + '/diffs/')) continue;
    const range = /\/([a-f0-9]{40})\.\.([a-f0-9]{40})$/i.exec(location.pathname);
    const observed = range ? revisions(range[1], range[2])
      : location.searchParams.get('pull_number') === route.number
        ? revisions(location.searchParams.get('sha1'), location.searchParams.get('sha2')) : undefined;
    if (!observed) continue;
    if (pair && (pair.base !== observed.base || pair.head !== observed.head)) return;
    pair = observed;
  }
  return pair;
}

function fileStatus(node?: HTMLElement): ChangedFile['status'] {
  const sprite = node?.querySelector('use[href*="octicon_diff-"]')?.getAttribute('href');
  if (node?.dataset.fileDeleted === 'true' || sprite?.includes('removed')) return 'D';
  if (sprite?.includes('added')) return 'A';
  if (sprite?.includes('renamed')) return 'R';
  return 'M';
}

function oldName(value: string, newPath: string): string | undefined {
  const compact = /^(.*?)\{(.*?)\s*→\s*(.*?)\}(.*)$/.exec(value);
  if (compact && compact[1] + compact[3] + compact[4] === newPath) return compact[1] + compact[2] + compact[4];
  if (value.endsWith(' → ' + newPath)) return value.slice(0, -newPath.length - 3);
}

export function nativeFiles(root: HTMLElement): ChangedFile[] {
  const tree = new Map<string, { path: string; status: ChangedFile['status']; node: HTMLElement }>();
  const layout = root.closest('diff-layout') ?? document;
  for (const node of layout.querySelectorAll<HTMLElement>('file-tree [data-tree-entry-type="file"]')) {
    const anchor = node.querySelector<HTMLAnchorElement>('a[href^="#diff-"]')?.hash.slice(1);
    const path = record(record(parseData(node.dataset.hydroClickPayload).payload).data).path;
    if (anchor && typeof path === 'string' && path) tree.set(anchor, { path, status: fileStatus(node), node });
  }
  for (const header of root.querySelectorAll<HTMLElement>('.js-file-header[data-anchor][data-path]')) {
    const id = header.dataset.anchor!;
    if (!tree.has(id)) tree.set(id, { path: header.dataset.path!, status: fileStatus(header), node: header });
  }
  return Array.from(tree, ([id, { path, status, node }]) => {
    const file = document.getElementById(id);
    const header = file?.querySelector<HTMLElement>('.js-file-header');
    const title = header?.querySelector('a.Truncate-text')?.textContent?.trim()
      ?? node.querySelector('a')?.textContent?.trim() ?? '';
    const previous = oldName(title, path);
    return { id, newPath: path, oldPath: previous ?? (status === 'R' ? '' : path),
      status: previous ? 'R' : status };
  });
}

export function focusNative(root: HTMLElement, file: ChangedFile, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(false); return; }
    const finish = (result: boolean) => {
      clearTimeout(timer);
      observer.disconnect();
      signal.removeEventListener('abort', abort);
      resolve(result);
    };
    const abort = () => finish(false);
    const check = () => {
      const item = document.getElementById(file.id);
      if (!item || !root.contains(item)) return;
      const expand = item.querySelector<HTMLElement>('.js-file-header .js-details-target[aria-expanded="false"]');
      finish(true);
      expand?.click();
      item.scrollIntoView({ block: 'start', inline: 'nearest' });
    };
    const observer = new MutationObserver(check);
    const timer = window.setTimeout(() => finish(false), 2500);
    signal.addEventListener('abort', abort, { once: true });
    observer.observe(root, { childList: true, subtree: true });
    check();
  });
}

const resumeKey = 'ghir.resume';
export interface Resume { key: string; file: string; mode: DiffMode; scrollTop: number }

export function saveResume(resume: Resume): void {
  sessionStorage.setItem(resumeKey, JSON.stringify(resume));
}

export function takeResume(route: Route): Resume | undefined {
  try {
    const saved = parseData(sessionStorage.getItem(resumeKey));
    sessionStorage.removeItem(resumeKey);
    if (saved.key === route.key && typeof saved.file === 'string' && (saved.mode === 'split' || saved.mode === 'unified')) {
      return { key: route.key, file: saved.file, mode: saved.mode, scrollTop: Number(saved.scrollTop) || 0 };
    }
  } catch {
    // Continue with normal manual entry if browser storage is unavailable.
  }
}
