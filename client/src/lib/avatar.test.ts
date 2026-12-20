import { describe, expect, it } from 'vitest';
import { AVATAR_GRID, generatedAvatar } from './avatar';

describe('generatedAvatar', () => {
  it('is the same for a username every time, whatever its case', () => {
    expect(generatedAvatar('Alice')).toEqual(generatedAvatar('alice'));
  });

  it('differs between players', () => {
    const names = Array.from({ length: 40 }, (_, i) => `player${i}`);
    const patterns = new Set(names.map((n) => generatedAvatar(n).cells.join('')));
    const colors = new Set(names.map((n) => generatedAvatar(n).colors[0]));
    expect(patterns.size).toBe(names.length);
    expect(colors.size).toBeGreaterThan(6);
  });

  it('draws a mirrored pattern with stones of both colours', () => {
    for (const name of ['a', 'bob', 'Kestrel', 'x_y-z', 'Ünïcødé', '']) {
      const { cells } = generatedAvatar(name);
      expect(cells).toHaveLength(AVATAR_GRID * AVATAR_GRID);
      for (let y = 0; y < AVATAR_GRID; y++) {
        const row = cells.slice(y * AVATAR_GRID, (y + 1) * AVATAR_GRID);
        expect(row).toEqual([...row].reverse());
      }
      expect(cells.filter((c) => c === 1).length).toBeGreaterThanOrEqual(2);
      expect(cells.filter((c) => c === 2).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('gives every guest the same grey tile', () => {
    expect(generatedAvatar('guest-1234', true)).toEqual(generatedAvatar('guest-9876', true));
    expect(generatedAvatar('guest-1234', true).colors).not.toEqual(generatedAvatar('guest-1234').colors);
  });
});
