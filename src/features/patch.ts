import { parsePatch } from 'diff';

type Line = { number?: number; text: string; kind: 'context' | 'added' | 'removed' };

export function renderPatch(patch: string, split: boolean): HTMLElement {
  const hunks = parsePatch(patch).flatMap((entry) => entry.hunks);
  if (!hunks.length) throw new Error('此文件的文本 Diff 不可用，请使用 GitHub 原生查看');
  const table = document.createElement('table');
  table.className = 'gir-patch' + (split ? ' gir-patch-split' : '');
  const body = table.createTBody();
  const cell = (row: HTMLTableRowElement, value: string, kind: string) => {
    const el = row.insertCell();
    el.className = kind;
    el.textContent = value;
  };
  const number = (row: HTMLTableRowElement, value?: number) => cell(row, value === undefined ? '' : String(value), 'gir-patch-number');
  const code = (row: HTMLTableRowElement, line?: Line) => {
    const marker = line?.kind === 'added' ? '+' : line?.kind === 'removed' ? '−' : ' ';
    cell(row, line ? marker + ' ' + line.text : '', 'gir-patch-code ' + (line?.kind ?? 'empty'));
  };

  for (const hunk of hunks) {
    const heading = body.insertRow().insertCell();
    heading.className = 'gir-patch-hunk';
    heading.colSpan = split ? 4 : 3;
    heading.textContent = '@@ -' + hunk.oldStart + ',' + hunk.oldLines + ' +' + hunk.newStart + ',' + hunk.newLines + ' @@';
    let left = hunk.oldStart;
    let right = hunk.newStart;
    const removed: Line[] = [];
    const added: Line[] = [];
    const flush = () => {
      for (let index = 0; index < Math.max(removed.length, added.length); index++) {
        const row = body.insertRow();
        number(row, removed[index]?.number);
        code(row, removed[index]);
        number(row, added[index]?.number);
        code(row, added[index]);
      }
      removed.length = 0;
      added.length = 0;
    };
    for (const raw of hunk.lines) {
      const marker = raw[0];
      if (marker === '\\') continue;
      const text = raw.slice(1);
      const oldNumber = marker === '+' ? undefined : left++;
      const newNumber = marker === '-' ? undefined : right++;
      const kind = marker === '+' ? 'added' : marker === '-' ? 'removed' : 'context';
      if (split && kind !== 'context') {
        if (kind === 'added') added.push({ number: newNumber, text, kind });
        else removed.push({ number: oldNumber, text, kind });
        continue;
      }
      if (split) flush();
      const row = body.insertRow();
      number(row, oldNumber);
      if (split) code(row, { text, kind });
      number(row, newNumber);
      code(row, { text, kind });
    }
    if (split) flush();
  }
  return table;
}
