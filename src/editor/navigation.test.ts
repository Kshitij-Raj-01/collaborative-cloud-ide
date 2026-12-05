import { expect, it } from 'vitest';
import { linePosition } from './navigation';

it('maps one-based line and column positions to textarea offsets', () => {
  expect(linePosition('first\nsecond\nlast', '2:3')).toEqual({ offset: 8, line: 2, column: 3 }); expect(linePosition('first\nsecond', ' 2 ')).toEqual({ offset: 6, line: 2, column: 1 });
});
it('supports empty source, empty lines and the final empty line', () => {
  expect(linePosition('', '1')).toEqual({ offset: 0, line: 1, column: 1 }); expect(linePosition('a\n\nb\n', '2:99')).toEqual({ offset: 2, line: 2, column: 1 }); expect(linePosition('a\n\nb\n', '4')).toEqual({ offset: 5, line: 4, column: 1 });
});
it('clamps columns to the line end and avoids splitting a Unicode surrogate pair', () => {
  expect(linePosition('a😀b\nnext', '1:3')).toEqual({ offset: 1, line: 1, column: 2 }); expect(linePosition('a😀b\nnext', '1:4').offset).toBe(3); expect(linePosition('a😀b\nnext', '1:999').offset).toBe(4); expect(linePosition('\tx', '1:2').offset).toBe(1);
});
it('rejects malformed, nonpositive, fractional and unsafe locations', () => {
  for (const value of ['', '0', '-1', '1:0', '1.5', '1:2:3', ':2', '1e2', 'NaN', 'Infinity', '9007199254740992', '1:9007199254740992']) expect(() => linePosition('a', value)).toThrow();
  expect(() => linePosition('a', '2')).toThrow('1 line'); expect(() => linePosition('a\nb', '3')).toThrow('2 lines');
});
