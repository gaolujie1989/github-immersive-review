import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';
import { version } from './package.json';

const repository = 'https://github.com/gaolujie1989/github-immersive-review';
const release = repository + '/releases/latest/download';
const privateSite = process.env.GHIR_PRIVATE_ORIGIN;

function matchSite(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value || url.hostname.includes('*')) {
    throw new Error('GHIR_PRIVATE_ORIGIN must be an HTTP(S) origin without a path or wildcard');
  }
  return url.protocol + '//' + url.hostname + '/*';
}

export default defineConfig({
  build: { target: 'es2022' },
  define: { __GHIR_PRIVATE_ORIGIN__: JSON.stringify(privateSite ?? '') },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'GitHub Immersive Review',
        namespace: repository,
        version,
        description: 'Mobile-first code reading for GitHub pull requests',
        match: [privateSite ? matchSite(privateSite) : 'https://github.com/*'],
        'run-at': 'document-idle',
        noframes: true,
        grant: ['GM_getValue', 'GM_setValue', 'GM_addStyle'],
        homepageURL: repository,
        supportURL: repository + '/issues',
        ...(privateSite ? {} : {
          updateURL: release + '/github-review.meta.js',
          downloadURL: release + '/github-review.user.js',
        }),
      },
      build: { fileName: 'github-review.user.js', metaFileName: true, autoGrant: false },
    }),
  ],
});
