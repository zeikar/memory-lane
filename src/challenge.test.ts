import { describe, expect, it } from 'vitest';
import { type Challenge, decodeChallenge, encodeChallenge } from './challenge';

const sent: Challenge = {
  center: { lat: 37.557, lon: 126.924 },
  label: '서교동, 서울특별시',
  mode: 'quiz',
  score: 62,
  streets: ['양화로', '동교로', 'Rue de l’Hôtel'],
};
const raw = (data: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(data)))).replaceAll('+', '-').replaceAll('/', '_');

describe('challenge links', () => {
  it('round-trips, names in any script included', () => {
    expect(decodeChallenge(encodeChallenge(sent))).toEqual(sent);
    const whole: Challenge = { ...sent, mode: 'landmarks', streets: [] };
    expect(decodeChallenge(encodeChallenge(whole))).toEqual(whole);
  });

  it('is safe in a URL and holds the location only to about 100 m', () => {
    const payload = encodeChallenge({ ...sent, center: { lat: 37.556812, lon: 126.923694 } });
    expect(payload).toMatch(/^[\w-]+$/);
    expect(decodeChallenge(payload)?.center).toEqual({ lat: 37.557, lon: 126.924 });
  });

  it('turns down a link that was cut short or edited', () => {
    const payload = encodeChallenge(sent);
    expect(decodeChallenge(payload.slice(0, -10))).toBeNull();
    expect(decodeChallenge('')).toBeNull();
    expect(decodeChallenge('%%%')).toBeNull();
    const good = [1, 37.557, 126.924, 'Here', 'quiz', 62, ['A']];
    expect(decodeChallenge(raw(good))).not.toBeNull();
    const broken: [number, unknown][] = [
      [0, 2],
      [1, '37'],
      [1, 90],
      [2, 200],
      [3, ''],
      [3, 'x'.repeat(200)],
      [4, 'blank'],
      [5, 101],
      [5, -1],
      [5, 1.5],
      [6, []],
      [6, ['A', 'B', 'C', 'D', 'E', 'F']],
      [6, [1]],
    ];
    for (const [i, value] of broken) {
      const edited = good.map((v, k) => (k === i ? value : v));
      expect(decodeChallenge(raw(edited)), `${i}: ${String(value)}`).toBeNull();
    }
  });
});
