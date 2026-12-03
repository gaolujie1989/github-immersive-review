export interface Route {
  key: string;
  number: string;
  repo: string;
  path: string;
  wholePull: boolean;
}

export interface Revisions { base: string; head: string }

export function parseRoute(url: URL): Route | null {
  const match = /^\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/(?:files|changes)(?:\/([0-9a-f.]+))?\/?$/i.exec(url.pathname);
  if (!match) return null;
  const params = new URLSearchParams(url.search);
  params.sort();
  return { key: url.pathname + '?' + params, number: match[2], repo: match[1],
    path: '/' + match[1] + '/pull/' + match[2], wholePull: !match[3] && !params.has('sha1') && !params.has('sha2') };
}

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

export function parseData(value?: string | null): Record<string, unknown> {
  try { return record(JSON.parse(value ?? 'null')); }
  catch { return {}; }
}

export function revisions(base: unknown, head: unknown): Revisions | undefined {
  const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
  if (sha(base) && sha(head)) return { base, head };
}

export function blobPath(repo: string, ref: string, path: string): string {
  const segments = path.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..')) throw new Error('GitHub 文件路径不可用');
  return '/' + repo + '/blob/' + ref + '/' + segments.map(encodeURIComponent).join('/');
}
