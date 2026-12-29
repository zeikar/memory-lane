import type { Place } from './osm';
import type { Mode } from './sheet';

/** A place played before, with the best score on each help level. Kept in this browser only. */
export interface Played {
  place: Place;
  best: Partial<Record<Mode, number>>;
}

const KEY = 'memory-lane-places';
const MAX_PLACES = 20;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The same place within about 100 m, however it was found. */
export const samePlace = (a: Place, b: Place) =>
  a.center.lat.toFixed(3) === b.center.lat.toFixed(3) && a.center.lon.toFixed(3) === b.center.lon.toFixed(3);

const isPlayed = (v: unknown): v is Played => {
  const p = v as Played | null;
  return (
    typeof p?.place?.center?.lat === 'number' &&
    typeof p.place.center.lon === 'number' &&
    typeof p.place.name === 'string' &&
    typeof p.place.label === 'string' &&
    typeof p.best === 'object' &&
    p.best !== null
  );
};

/** Most recently played first. Empty when storage is blocked or holds something else. */
export function playedPlaces(store: () => Store = () => localStorage): Played[] {
  try {
    const saved: unknown = JSON.parse(store().getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(isPlayed) : [];
  } catch {
    // Reading localStorage itself throws where the browser blocks it. The game works without it.
    return [];
  }
}

/** Notes a finished round and returns the best score there before it, if there was one. */
export function recordScore(
  place: Place,
  mode: Mode,
  score: number,
  store: () => Store = () => localStorage,
): number | undefined {
  const all = playedPlaces(store);
  const known = all.find((p) => samePlace(p.place, place));
  const before = known?.best[mode];
  const entry: Played = { place, best: { ...known?.best, [mode]: Math.max(score, before ?? 0) } };
  const next = [entry, ...all.filter((p) => p !== known)].slice(0, MAX_PLACES);
  try {
    store().setItem(KEY, JSON.stringify(next));
  } catch {
    // Blocked or full: the round still counts, it just isn't remembered.
  }
  return before;
}

export function forgetPlaces(store: () => Store = () => localStorage): void {
  try {
    store().removeItem(KEY);
  } catch {
    // Blocked, so there was nothing saved to forget.
  }
}
