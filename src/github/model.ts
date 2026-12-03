import { blobPath, record, revisions, type Revisions, type Route } from './context';
import { nativeFiles, nativeRevisions } from './native';
import { readBlob, readPublicApi, ReadError } from './request';

export interface ChangedFile {
  id: string;
  oldPath: string;
  newPath: string;
  status: 'A' | 'D' | 'R' | 'M';
  added?: number;
  removed?: number;
  patch?: string;
}

export interface Model {
  files: ChangedFile[];
  revisions?: Revisions;
  source?: string;
  incomplete: boolean;
}

function publicFile(value: unknown): ChangedFile | undefined {
  const file = record(value);
  if (typeof file.filename !== 'string' || !file.filename) return;
  const status = file.status === 'added' || file.status === 'copied' ? 'A'
    : file.status === 'removed' ? 'D' : file.status === 'renamed' ? 'R' : 'M';
  return { id: file.filename, oldPath: status === 'R'
    ? typeof file.previous_filename === 'string' ? file.previous_filename : '' : file.filename,
    newPath: file.filename, status,
    added: typeof file.additions === 'number' ? file.additions : undefined,
    removed: typeof file.deletions === 'number' ? file.deletions : undefined,
    patch: typeof file.patch === 'string' ? file.patch : undefined };
}

function pullRefs(pull: Record<string, unknown>): Revisions | undefined {
  return revisions(record(pull.base).sha, record(pull.head).sha);
}

function headRepo(value: unknown): string | undefined {
  const repo = record(value).full_name;
  if (typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo)) return repo;
}

async function publicModel(route: Route, signal: AbortSignal): Promise<Model> {
  if (location.hostname !== 'github.com' || !route.wholePull) {
    throw new ReadError('无法读取当前比较。请在 GitHub 原生 Files changed 页面查看。');
  }
  const api = '/repos/' + route.repo;
  const endpoint = api + '/pulls/' + route.number;
  let pull: Record<string, unknown>;
  try {
    pull = record(await readPublicApi(endpoint, signal));
  } catch (error) {
    if (error instanceof ReadError && error.status === 404) {
      throw new ReadError('当前页面没有可读取的原生 Diff，公开 API 也无法访问此 PR。若 GitHub 提供经典 Files changed 视图，可切换后重试。');
    }
    throw error;
  }
  const pair = pullRefs(pull);
  if (!pair) throw new ReadError('无法确认 PR 的当前提交');
  const files: ChangedFile[] = [];
  const expected = typeof pull.changed_files === 'number' ? pull.changed_files : Infinity;
  const maxFiles = 1000;
  const compare = readPublicApi(api + '/compare/' + pair.base + '...' + pair.head + '?per_page=1', signal)
    .then((value) => revisions(record(record(value).merge_base_commit).sha, pair.head))
    .catch(() => undefined);
  for (let page = 1; page <= maxFiles / 100 && files.length < expected; page++) {
    const list = await readPublicApi(endpoint + '/files?per_page=100&page=' + page, signal);
    if (!Array.isArray(list)) throw new ReadError('GitHub 未返回变更文件列表');
    files.push(...list.map(publicFile).filter((file) => file !== undefined));
    if (list.length < 100) break;
  }
  const confirmed = pullRefs(record(await readPublicApi(endpoint, signal)));
  if (confirmed?.base !== pair.base || confirmed.head !== pair.head) {
    throw new ReadError('读取期间 PR 提交有更新，请重试');
  }
  return { files, revisions: await compare, source: headRepo(record(pull.head).repo),
    incomplete: expected !== Infinity ? files.length < expected : files.length >= maxFiles };
}

export async function loadModel(root: HTMLElement | null, route: Route, signal: AbortSignal): Promise<Model> {
  if (!root) return publicModel(route, signal);
  const files = nativeFiles(root);
  const nativeCount = document.querySelector('#files_tab .Counter, #files_tab_counter')?.textContent?.trim() ?? '';
  const count = Number(nativeCount.replace(/,/g, ''));
  let exact = nativeRevisions(root, route);
  let source: string | undefined;
  if (!exact && route.wholePull && location.hostname === 'github.com' && files.length) {
    try {
      const pull = record(await readPublicApi('/repos/' + route.repo + '/pulls/' + route.number, signal));
      const pair = pullRefs(pull);
      const links = root.querySelectorAll<HTMLAnchorElement>('.js-file-header-dropdown a[href*="/blob/"]');
      const linked = new Set(Array.from(links, (link) => /\/blob\/([a-f0-9]{40})\//i.exec(link.pathname)?.[1]).filter(Boolean));
      if (pair && linked.size === 1 && linked.has(pair.head)) {
        const value = record(await readPublicApi('/repos/' + route.repo + '/compare/' + pair.base + '...' + pair.head + '?per_page=1', signal));
        exact = revisions(record(value.merge_base_commit).sha, pair.head);
        source = headRepo(record(pull.head).repo);
      }
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  return { files, revisions: exact, source, incomplete: count > files.length || Boolean(root.querySelector('.js-diff-load-more')) };
}

export async function readFile(route: Route, model: Model, file: ChangedFile, mode: 'before' | 'after',
  signal: AbortSignal): Promise<string> {
  const ref = model.revisions?.[mode === 'before' ? 'base' : 'head'];
  const path = mode === 'before' ? file.oldPath : file.newPath;
  if (!ref || !path) throw new ReadError('无法确认当前比较的提交或文件路径');
  try {
    return await readBlob(blobPath(route.repo, ref, path), ref, path, signal);
  } catch (error) {
    if (mode !== 'after' || !model.source || model.source === route.repo
        || !(error instanceof ReadError) || error.status !== 404) throw error;
    return readBlob(blobPath(model.source, ref, path), ref, path, signal);
  }
}
