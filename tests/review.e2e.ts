import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

const origin = 'https://github.com';
const repo = '/user/project';
const pull = repo + '/pull/7';
const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const target = 'c'.repeat(40);
const bundle = readFileSync('dist/github-review.user.js', 'utf8');
const longName = 'src/a-file-with-a-long-name-that-needs-to-keep-to-a-single-line.ts';
const files = [
  { id: 'diff-one', path: longName, title: longName, status: 'modified', old: longName },
  { id: 'diff-two', path: 'src/new.ts', title: 'src/old.ts → src/new.ts', status: 'renamed', old: 'src/old.ts' },
  { id: 'diff-three', path: 'added.ts', title: 'added.ts', status: 'added', old: 'added.ts' },
  { id: 'diff-four', path: 'deleted.ts', title: 'deleted.ts', status: 'removed', old: 'deleted.ts' },
];

function classic(split: boolean): string {
  return `<diff-layout><file-tree>${files.map((file) => `<div data-tree-entry-type="file"
    data-hydro-click-payload='${JSON.stringify({ payload: { data: { path: file.path } } })}'>
    <a href="#${file.id}"><svg><use href="#octicon_diff-${file.status}_16"></use></svg>${file.path}</a>
    </div>`).join('')}</file-tree>
    <div id="files" class="js-diff-container">${files.map((file) => `<div id="${file.id}" class="file">
    <div class="js-file-header" data-anchor="${file.id}" data-path="${file.path}">
    <a class="Truncate-text">${file.title}</a></div>
    <deferred-diff-lines data-url="${repo}/diffs/${base}..${head}?base_sha=${base}">
    <table class="diff-table${split ? ' file-diff-split' : ''}"><tbody><tr>
    <td class="blob-code"><span class="blob-code-inner">native diff</span></td>
    </tr></tbody></table></deferred-diff-lines><textarea aria-label="原生评论"></textarea>
    </div>`).join('')}</div></diff-layout>`;
}

async function setup(page: Page, modern = false) {
  const paths: string[] = [];
  await page.addInitScript(() => {
    Object.assign(window, {
      GM_getValue: (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null'),
      GM_setValue: (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value)),
      GM_addStyle: (css: string) => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      },
    });
  });
  await page.addInitScript({ content: 'document.addEventListener("DOMContentLoaded",()=>{\n' + bundle + '\n})' });
  await page.route('**/*', async (request) => {
    const url = new URL(request.request().url());
    paths.push(url.pathname);
    if (url.host === 'api.github.com') {
      const headers = { 'Access-Control-Allow-Origin': '*' };
      if (url.pathname.includes('/compare/')) {
        await request.fulfill({ json: { merge_base_commit: { sha: base } }, headers });
      } else if (url.pathname.endsWith('/files')) {
        await request.fulfill({ json: files.map((file) => ({ filename: file.path, previous_filename: file.old, status: file.status,
          patch: '@@ -1,1 +1,1 @@\n-old line\n+new line' })), headers });
      } else {
        await request.fulfill({ json: { changed_files: files.length, base: { sha: target },
          head: { sha: head, repo: { full_name: 'user/project' } } }, headers });
      }
    } else if (url.pathname === pull || url.pathname.startsWith(pull + '/files') || url.pathname === pull + '/changes') {
      const split = url.searchParams.get('diff') === 'split';
      const content = url.pathname === pull ? '<h2>Conversation</h2>'
        : modern ? '<react-app app-name="pull-requests"><p>New files page</p></react-app>' : classic(split);
      await request.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="diff-view" content="${split ? 'split' : 'unified'}">
        </head><body><main style="contain:layout;overflow:clip"><h1>Native page</h1>${content}</main></body></html>` });
    } else if (url.pathname.startsWith(repo + '/blob/')) {
      const match = /^\/user\/project\/blob\/([a-f]{40})\/(.+)$/.exec(url.pathname)!;
      const payload = { codeViewBlobLayoutRoute: { path: decodeURIComponent(match[2]), refInfo: { currentOid: match[1] },
        blob: { viewable: true, truncated: false } }, 'codeViewBlobLayoutRoute.StyledBlob': {
        rawLines: [match[1] === base ? 'const version = "old";' : 'const version = "new";', '<script>source text</script>'],
      } };
      await request.fulfill({ contentType: 'text/html', body:
        '<script type="application/json" data-target="react-app.embeddedData">' +
        JSON.stringify({ payload }).replaceAll('<', '\\u003c') + '</script>' });
    } else {
      await request.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto(origin + pull + (modern ? '/changes' : '/files'));
  await page.getByRole('button', { name: '沉浸阅读' }).click();
  return paths;
}

test('classic native split and unified refresh into the same selected file', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 412 });
  await setup(page);
  await expect(page.getByText('变更文件 (4)')).toBeVisible();
  await page.getByRole('button', { name: '下一个文件' }).click();
  await page.getByRole('button', { name: '左右', exact: true }).click();
  await expect(page.locator('.gir-native .file-diff-split')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'new.ts (2/4)' })).toBeVisible();
  await page.getByRole('button', { name: '合并', exact: true }).click();
  await expect(page.locator('.gir-native .diff-table:not(.file-diff-split)')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'new.ts (2/4)' })).toBeVisible();
  await page.getByRole('button', { name: '退出沉浸式阅读' }).click();
  await expect(page.locator('main h1')).toBeVisible();
});

test('full files use exact revisions and renamed paths from the classic DOM', async ({ page }) => {
  const paths = await setup(page);
  await page.getByRole('button', { name: '下一个文件' }).click();
  await page.getByRole('button', { name: '旧版', exact: true }).click();
  await expect(page.locator('.gir-source')).toContainText('const version = "old";');
  await expect(page.locator('.gir-source script')).toHaveCount(0);
  await page.getByRole('button', { name: '新版', exact: true }).click();
  await expect(page.locator('.gir-source')).toContainText('const version = "new";');
  expect(paths).toContain(repo + '/blob/' + base + '/src/old.ts');
  expect(paths).toContain(repo + '/blob/' + head + '/src/new.ts');
  await page.getByRole('button', { name: '下一个文件' }).click();
  await page.getByRole('button', { name: '旧版', exact: true }).click();
  await expect(page.getByText('新增文件没有旧版。')).toBeVisible();
  await page.getByRole('button', { name: '下一个文件' }).click();
  await page.getByRole('button', { name: '新版', exact: true }).click();
  await expect(page.getByText('删除文件没有新版。')).toBeVisible();
});

test('resizes the tree and keeps filenames on one line across rotation', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 412 });
  await setup(page);
  const handle = page.getByRole('separator', { name: '调整文件树宽度' });
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(x + 100, box.y + 50, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('.gir-panel')).toHaveCSS('width', '280px');
  await expect(page.locator('.gir-file-label').first()).toHaveCSS('white-space', 'nowrap');
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(handle).toBeHidden();
  await page.getByRole('button', { name: /a-file-with-a-long-name/ }).first().click();
  await expect(page.getByText('变更文件 (4)')).toBeVisible();
  await page.setViewportSize({ width: 900, height: 412 });
  await expect(page.locator('.gir-panel')).toHaveCSS('width', '280px');
});

test('keeps the current page and draft when changing native layout with a comment in progress', async ({ page }) => {
  await setup(page);
  const draft = page.locator('#diff-one textarea');
  await draft.fill('This comment is still being drafted');
  await page.getByRole('button', { name: '左右', exact: true }).click();
  await expect(page.getByText('当前 Diff 有正在编辑的评论。', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '退出沉浸式阅读' }).click();
  await expect(draft).toHaveValue('This comment is still being drafted');
});

test('public fallback supports both patch layouts and reads the merge-base file', async ({ page }) => {
  const paths = await setup(page, true);
  await expect(page.locator('.gir-patch .removed')).toContainText('old line');
  await page.getByRole('button', { name: '左右', exact: true }).click();
  await expect(page.locator('.gir-patch-split tr').filter({ hasText: 'old line' })).toContainText('new line');
  await page.getByRole('button', { name: '旧版', exact: true }).click();
  await expect(page.locator('.gir-source')).toContainText('const version = "old";');
  expect(paths).toContain(repo + '/blob/' + base + '/' + longName);
  expect(paths).toContain('/repos' + repo + '/compare/' + target + '...' + head);
  await page.evaluate((path) => history.pushState({}, '', path), pull);
  await expect(page.locator('.gir-shell, .gir-entry')).toHaveCount(0);
});
