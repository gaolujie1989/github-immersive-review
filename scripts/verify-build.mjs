import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const metadata = readFileSync('dist/github-review.meta.js', 'utf8').trim();
const bundle = readFileSync('dist/github-review.user.js', 'utf8');
const readField = (name) => metadata.match(new RegExp('^// @' + name + '\\s+([^\\r\\n]+)', 'm'))?.[1].trim();

assert.equal(readField('version'), version);
assert.ok(bundle.startsWith(metadata));
assert.ok(bundle.trim().length > metadata.length);
assert.doesNotMatch(metadata, /^\/\/ @(?:require|resource|connect)\s/m);
if (process.env.GHIR_PRIVATE_ORIGIN) {
  const url = new URL(process.env.GHIR_PRIVATE_ORIGIN);
  assert.equal(readField('match'), url.protocol + '//' + url.hostname + '/*');
  assert.equal(readField('updateURL'), undefined);
  assert.equal(readField('downloadURL'), undefined);
} else {
  assert.equal(readField('match'), 'https://github.com/*');
  for (const [field, asset] of [['updateURL', 'meta'], ['downloadURL', 'user']]) {
    assert.equal(readField(field), 'https://github.com/gaolujie1989/github-immersive-review/releases/latest/download/github-review.' + asset + '.js');
  }
}
