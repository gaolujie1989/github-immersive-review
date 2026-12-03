import { parseData, record } from './context';

const maxSourceBytes = 1024 * 1024;

export class ReadError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

async function get(url: URL, signal: AbortSignal): Promise<Response> {
  const sameOrigin = url.origin === location.origin;
  if (!sameOrigin && (location.hostname !== 'github.com' || url.origin !== 'https://api.github.com')) {
    throw new ReadError('GitHub 请求地址不可用');
  }
  let response: Response;
  try {
    response = await fetch(url, { credentials: sameOrigin ? 'same-origin' : 'omit', redirect: 'manual', signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ReadError('GitHub 请求失败，请检查网络后重试');
  }
  if (response.type === 'opaqueredirect') throw new ReadError('GitHub 返回重定向，请检查登录状态');
  if (response.ok) return response;
  await response.body?.cancel();
  const message = response.status === 404 ? '文件、版本或 PR 不可访问'
    : response.status === 401 || response.status === 403 ? 'GitHub 拒绝了读取请求，请检查权限或限流'
      : 'GitHub 请求失败（HTTP ' + response.status + '）';
  throw new ReadError(message, response.status);
}

async function boundedText(response: Response, limit: number): Promise<string> {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new ReadError('文件超过可显示大小，请使用 GitHub 原生查看');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new ReadError('文件超过可显示大小，请使用 GitHub 原生查看');
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function readPublicApi(path: string, signal: AbortSignal): Promise<unknown> {
  return JSON.parse(await boundedText(await get(new URL('https://api.github.com' + path), signal), 6 * maxSourceBytes));
}

export async function readBlob(path: string, ref: string, filePath: string, signal: AbortSignal): Promise<string> {
  const response = await get(new URL(path, location.origin), signal);
  const content = await boundedText(response, 10 * maxSourceBytes);
  const doc = new DOMParser().parseFromString(content, 'text/html');
  const entries = doc.querySelectorAll('script[data-target="react-app.embeddedData"]');
  for (const entry of entries) {
    const payload = record(parseData(entry.textContent).payload);
    const layout = record(payload.codeViewBlobLayoutRoute);
    if (layout.path !== filePath || record(layout.refInfo).currentOid !== ref) continue;
    const blob = record(layout.blob);
    if (blob.truncated === true || blob.large === true || blob.viewable === false || blob.image === true
        || record(blob.headerInfo).isGitLfs === true) {
      throw new ReadError('此文件请在 GitHub 原生页面查看');
    }
    const styled = record(payload['codeViewBlobLayoutRoute.StyledBlob']);
    const lines = styled.rawLines ?? blob.rawLines;
    if (Array.isArray(lines) && lines.every((line) => typeof line === 'string')) {
      const source = lines.join('\n');
      if (source.length > maxSourceBytes) throw new ReadError('文件超过可显示大小，请使用 GitHub 原生查看');
      return source;
    }
  }
  throw new ReadError('无法读取该提交的完整文本，请使用 GitHub 原生查看');
}
