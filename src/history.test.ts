import { describe, expect, it } from 'vitest';
import { forgetPlaces, playedPlaces, recordScore } from './history';
import type { Place } from './osm';

function memoryStore(initial?: string) {
  let value = initial ?? null;
  const store = { getItem: () => value, setItem: (_: string, v: string) => void (value = v), removeItem: () => void (value = null) };
  return () => store;
}
const place = (name: string, lat: number): Place => ({ name, label: name, detail: '', center: { lat, lon: 127 } });

describe('played places', () => {
  it('keeps the best score per place and level, the last played first', () => {
    const store = memoryStore();
    expect(recordScore(place('A', 37.1), 'quiz', 40, store)).toBeUndefined();
    recordScore(place('B', 37.2), 'quiz', 10, store);
    expect(recordScore(place('A', 37.1), 'quiz', 30, store)).toBe(40);
    expect(recordScore(place('A', 37.1), 'roads', 5, store)).toBeUndefined();
    expect(playedPlaces(store).map((p) => [p.place.name, p.best])).toEqual([
      ['A', { quiz: 40, roads: 5 }],
      ['B', { quiz: 10 }],
    ]);
    forgetPlaces(store);
    expect(playedPlaces(store)).toEqual([]);
  });

  it('knows a place found another way by where it is', () => {
    const store = memoryStore();
    recordScore(place('Hongdae', 37.5568), 'quiz', 40, store);
    expect(recordScore(place('홍대', 37.557), 'quiz', 50, store)).toBe(40);
    expect(playedPlaces(store)).toHaveLength(1);
  });

  it('works without storage, and past junk in it', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    expect(playedPlaces(blocked)).toEqual([]);
    expect(recordScore(place('A', 37.1), 'quiz', 40, blocked)).toBeUndefined();
    expect(playedPlaces(memoryStore('{'))).toEqual([]);
    expect(playedPlaces(memoryStore('[1, null, {"place": {}}]'))).toEqual([]);
  });
});
