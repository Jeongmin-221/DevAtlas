import { describe, expect, it } from 'vitest';
import { layoutWingShelves, REAL_BOOKS_PER_CASE } from '../src/features/knowledge/library-scene.js';

describe('3D library shelf layout', () => {
  it('fills a wing wall with bookcases even when it has no knowledge (empty library still looks complete)', () => {
    const empty = layoutWingShelves(6.2, 0);
    expect(empty.wallCases.length).toBeGreaterThanOrEqual(2);
    expect(empty.freeCases).toHaveLength(0);
    expect(empty.capacity).toBe(empty.wallCases.length * REAL_BOOKS_PER_CASE);
  });

  it('adds a freestanding row when items exceed wall capacity, and centers cases on the wing', () => {
    const base = layoutWingShelves(6.2, 0);
    const many = layoutWingShelves(6.2, base.capacity + 5);
    expect(many.freeCases.length).toBe(1);
    expect(many.capacity).toBeGreaterThanOrEqual(base.capacity + 5);
    const sum = many.wallCases.reduce((a, b) => a + b, 0);
    expect(Math.abs(sum)).toBeLessThan(1e-9);
  });

  it('caps the freestanding row at the wall case count (overflow is listed, not drawn)', () => {
    const huge = layoutWingShelves(6.2, 10_000);
    expect(huge.freeCases.length).toBe(huge.wallCases.length);
    expect(huge.capacity).toBeLessThan(10_000);
  });
});
