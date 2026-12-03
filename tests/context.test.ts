import { describe, expect, it } from 'vitest';
import { blobPath, parseRoute, revisions } from '../src/github/context';

describe('GitHub PR routes and immutable files', () => {
  it('recognizes Files changed across navigation and flags commit ranges', () => {
    const root = 'https://github.com/example/repo/pull/27';
    expect(parseRoute(new URL(root + '/files?diff=split#diff-one'))).toMatchObject({
      repo: 'example/repo', number: '27', path: '/example/repo/pull/27', wholePull: true,
    });
    expect(parseRoute(new URL(root + '/changes'))?.wholePull).toBe(true);
    expect(parseRoute(new URL(root + '/files/' + 'a'.repeat(40)))?.wholePull).toBe(false);
    expect(parseRoute(new URL(root + '/commits'))).toBeNull();
  });

  it('rejects named revisions and traversal and encodes file paths', () => {
    const ref = 'a'.repeat(40);
    expect(revisions(ref, 'main')).toBeUndefined();
    expect(blobPath('owner/repo', ref, 'a b/旧 #.js')).toBe('/owner/repo/blob/' + ref + '/a%20b/%E6%97%A7%20%23.js');
    expect(() => blobPath('owner/repo', ref, '../file')).toThrow();
  });
});
