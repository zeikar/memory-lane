import type { LatLon } from './geo';
import type { Mode } from './sheet';

/** A round someone else played, sent as a link: the same place and help level, and a score to beat. */
export interface Challenge {
  center: LatLon;
  /** The district, as on the share image. Never a street address. */
  label: string;
  mode: Mode;
  score: number;
  /** The streets asked, in order, on the one-street-at-a-time level. Empty on the others. */
  streets: string[];
}

const VERSION = 1;
const MODES: Mode[] = ['quiz', 'landmarks', 'roads', 'alleys', 'buildings'];
const MAX_STREETS = 5;
const MAX_NAME = 120;

/** Rounded to about 100 m, like "Use my location", so a link doesn't carry an exact address. */
export const roundCenter = ({ lat, lon }: LatLon): LatLon => ({ lat: round3(lat), lon: round3(lon) });
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** The link's payload. Base64url, since percent-encoded Hangul is more than twice as long. */
export function encodeChallenge(c: Challenge): string {
  const { lat, lon } = roundCenter(c.center);
  const bytes = new TextEncoder().encode(JSON.stringify([VERSION, lat, lon, c.label, c.mode, c.score, c.streets]));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Null for anything that isn't a whole, sane challenge: links get cut short, and edited. */
export function decodeChallenge(payload: string): Challenge | null {
  let data: unknown;
  try {
    const raw = atob(payload.replaceAll('-', '+').replaceAll('_', '/'));
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (ch) => ch.charCodeAt(0))));
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const [version, lat, lon, label, mode, score, streets] = data as unknown[];
  const within = (v: unknown, max: number): v is number => typeof v === 'number' && Math.abs(v) <= max;
  const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_NAME;
  // The tiles stop at 85 degrees.
  if (version !== VERSION || !within(lat, 85) || !within(lon, 180) || !isName(label)) return null;
  if (!MODES.includes(mode as Mode) || !Number.isInteger(score) || !within(score, 100) || score < 0) return null;
  if (!Array.isArray(streets) || streets.length > MAX_STREETS || !streets.every(isName)) return null;
  if ((mode === 'quiz') !== streets.length > 0) return null;
  return { center: { lat, lon }, label, mode: mode as Mode, score, streets };
}
