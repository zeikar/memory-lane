import { describe, expect, it } from 'vitest';
import type { Pt } from './geo';
import { answerLine, combine, findSlip, pickQuestions, roundVerdict } from './quiz';
import { type NamedStreet, findSpurs, readDrawing, scoreStreet, streetFit } from './score';

const line = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  { x: x0, y: y0 },
  { x: x1, y: y1 },
];

/** A straight street along y = `y` from x0 to x1, cut into 8 m pieces like scoreDrawing's. */
function street(name: string, y: number, x0 = -400, x1 = 400): NamedStreet {
  const pieces = [];
  for (let x = x0; x < x1; x += 8) pieces.push({ a: { x, y }, b: { x: Math.min(x + 8, x1), y } });
  return { name, length: x1 - x0, recall: 0, pieces };
}

describe('pickQuestions', () => {
  const streets = Array.from({ length: 12 }, (_, i) => street(`St ${i}`, i * 50, -400, 400 - i * 20));

  it('asks five of the eight longest, longest first', () => {
    const picked = pickQuestions(streets, () => 0.5);
    expect(picked).toHaveLength(5);
    const longest = new Set(streets.slice(0, 8).map((s) => s.name));
    expect(picked.every((s) => longest.has(s.name))).toBe(true);
    expect(picked.map((s) => s.length)).toEqual([...picked.map((s) => s.length)].sort((a, b) => b - a));
  });

  it('leaves out streets too short to place, measured across, not along both carriageways', () => {
    // 240 m of pieces, but the two carriageways of a 120 m stretch.
    const dual = street('Dual', 100, 0, 120);
    dual.pieces.push(...street('Dual', 120, 0, 120).pieces);
    dual.length = 240;
    expect(pickQuestions([street('Long', 0), street('Stub', 200, 0, 120), dual]).map((s) => s.name)).toEqual(['Long']);
  });

  it('asks every street when there are five or fewer', () => {
    expect(pickQuestions(streets.slice(0, 4))).toHaveLength(4);
  });
});

describe('scoreStreet', () => {
  const asked = street('Main St', 0);

  it('scores a faithful line at 100 and fades past 18 m', () => {
    expect(scoreStreet(asked, [line(-400, 5, 400, 5)]).score).toBe(100);
    const off = scoreStreet(asked, [line(-400, 30, 400, 30)]);
    expect(off.recall).toBeCloseTo(10 / 22, 2);
    expect(scoreStreet(asked, [line(-400, 45, 400, 45)]).score).toBe(0);
  });

  it('counts a line along some other street as imaginary', () => {
    const r = scoreStreet(asked, [line(-400, 0, 400, 0), line(-400, 200, 400, 200)]);
    expect(r.precision).toBeCloseTo(0.5, 2);
  });

  it('counts a line drawn over and over once', () => {
    const r = scoreStreet(asked, Array.from({ length: 10 }, () => line(-400, 0, 0, 0)));
    expect(r.recall).toBeCloseTo(0.5, 1);
    expect(r.precision).toBeCloseTo(1, 2);
  });
});

describe('combine', () => {
  it('averages the scores and weights recall by street length', () => {
    const long = scoreStreet(street('Long', 0), [line(-400, 0, 400, 0)]);
    const short = scoreStreet(street('Short', 200, 0, 200), []);
    const r = combine([long, short]);
    expect(r.score).toBe(50);
    expect(r.recall).toBeCloseTo(800 / 1000, 2);
    // The skipped question drew nothing, so it doesn't pull precision down.
    expect(r.precision).toBeCloseTo(1, 2);
    expect(r.streets.map((s) => s.name)).toEqual(['Long', 'Short']);
  });
});

describe('roundVerdict', () => {
  it('says nothing about alleys, and owns up to a skipped round', () => {
    const asked = street('Main St', 0);
    expect(roundVerdict(combine([scoreStreet(asked, [])]))).toBe('Skipped the lot. Bold.');
    expect(roundVerdict(combine([scoreStreet(asked, [line(-400, 0, 400, 0)])]))).toMatch(/sleep/);
  });
});

describe('answerLine', () => {
  it('tells a skip from a miss', () => {
    const asked = street('Main St', 0);
    expect(answerLine(scoreStreet(asked, []), true)).toBe('Skipped.');
    expect(answerLine(scoreStreet(asked, [line(-400, 200, 400, 200)]), false)).toBe('Not that one.');
    expect(answerLine(scoreStreet(asked, [line(-400, 0, 400, 0)]), false)).toBe('Spot on.');
  });
});

describe('findSlip', () => {
  const main = street('Main St', 0);
  const other = street('Other St', 200);
  const pool = [main, other];

  it('says which way, and about how far, a well-shaped line is off', () => {
    expect(findSlip(main, [line(-400, 60, 400, 60)], pool, [])).toEqual({ kind: 'off', metres: 60, towards: 'north' });
    const slip = findSlip(main, [line(-400, -90, 400, -90)], pool, []);
    expect(slip).toEqual({ kind: 'off', metres: 90, towards: 'south' });
    expect(answerLine(scoreStreet(main, [line(-400, -90, 400, -90)]), false, slip)).toBe('Right idea, about 90 m too far south.');
  });

  it('names the street drawn instead, unless it is still to be asked', () => {
    const strokes = [line(-400, 200, 400, 200)];
    const r = scoreStreet(main, strokes);
    expect(answerLine(r, false, findSlip(main, strokes, pool, []))).toBe("That's Other St.");
    expect(answerLine(r, false, findSlip(main, strokes, pool, ['Other St']))).toBe("That's a different street.");
  });

  it('has nothing to say about a good answer, a skip, or a line that fits nowhere', () => {
    expect(findSlip(main, [line(-400, 0, 400, 0)], pool, [])).toBeNull();
    expect(findSlip(main, [], pool, [])).toBeNull();
    expect(findSlip(main, [line(0, -400, 0, 400)], pool, [])).toBeNull();
  });
});

describe('findSpurs', () => {
  const across = (x: number, y0: number, y1: number) => {
    const pieces = [];
    for (let y = y0; y < y1; y += 8) pieces.push({ a: { x, y }, b: { x, y: Math.min(y + 8, y1) } });
    return pieces;
  };

  it("doesn't ask for short side branches that share the name, but counts them as real", () => {
    const main = street('Main St', 0);
    const stub = across(0, 0, 80);
    const asked = { ...main, pieces: [...main.pieces, ...stub], length: main.length + 80 };
    expect(findSpurs(asked.pieces).filter(Boolean)).toHaveLength(stub.length);
    const r = scoreStreet(asked, [line(-400, 0, 400, 0)]);
    expect(r.recall).toBe(1);
    expect(r.streets[0]!.length).toBeCloseTo(800, 5);
    expect(scoreStreet(asked, [line(-400, 0, 400, 0), line(0, 0, 0, 80)]).precision).toBeGreaterThan(0.99);
  });

  it('carries on over a small gap in the mapping', () => {
    const [near, far] = [street('A', 0, -400, 0), street('A', 0, 12, 100)];
    expect(findSpurs([...near.pieces, ...far.pieces]).some(Boolean)).toBe(false);
    // A fragment shorter than the gap allowed, between two gaps, joins its neighbours and not itself.
    const fragment = street('A', 0, 10, 16);
    const rest = street('A', 0, 26, 110);
    expect(findSpurs([...fragment.pieces, ...near.pieces, ...rest.pieces]).some(Boolean)).toBe(false);
    const apart = street('A', 0, 40, 128);
    expect(findSpurs([...near.pieces, ...apart.pieces]).filter(Boolean)).toHaveLength(apart.pieces.length);
  });

  it('keeps both sides of a dual carriageway, and all of a street with no long run', () => {
    expect(findSpurs([...street('A', 0).pieces, ...street('A', 20).pieces]).some(Boolean)).toBe(false);
    expect(findSpurs(across(0, 0, 100)).some(Boolean)).toBe(false);
  });
});

describe('streetFit', () => {
  it('agrees with scoreStreet on the drawing moved by as much', () => {
    const main = street('Main St', 0);
    const drawn = [line(-400, 70, 300, 50), line(0, 200, 100, 260)];
    const fit = streetFit(main, readDrawing(drawn));
    for (const [dx, dy] of [[0, 0], [0, -60], [30, -40]] as const) {
      const moved = drawn.map((s) => s.map((p) => ({ x: p.x + dx, y: p.y + dy })));
      expect(Math.abs(fit(dx, dy) - scoreStreet(main, moved).score)).toBeLessThanOrEqual(1);
    }
  });
});
