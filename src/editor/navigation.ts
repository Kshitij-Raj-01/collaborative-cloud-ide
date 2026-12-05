export type TextPosition = { offset: number; line: number; column: number };

// Textarea and Y.Text positions are UTF-16. Never land inside a surrogate pair.
export function linePosition(text: string, value: string): TextPosition {
  const match = /^([1-9]\d*)(?::([1-9]\d*))?$/.exec(value.trim());
  if (!match) throw new Error('Enter a positive line number, optionally followed by :column.');
  const line = Number(match[1]); const requestedColumn = Number(match[2] ?? 1);
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(requestedColumn)) throw new Error('Line and column numbers are too large.');
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  if (line > starts.length) throw new Error(`This file has ${starts.length} ${starts.length === 1 ? 'line' : 'lines'}.`);
  const start = starts[line - 1]; const end = line < starts.length ? starts[line] - 1 : text.length;
  let offset = Math.min(start + requestedColumn - 1, end);
  const left = text.charCodeAt(offset - 1); const right = text.charCodeAt(offset);
  if (left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff) offset--;
  return { offset, line, column: offset - start + 1 };
}
