import { PbfWriter } from 'pbf';
import { type LatLon, type Pt, makeProjection } from '../src/geo';
import { tileLatLon } from '../src/osm';

/**
 * A made-up town, as a vector tile, so the tests need no network and know where every street
 * runs. The pin is in the middle of one tile, which holds the whole square.
 */
const TILE = { x: 13968, y: 6344 };
export const CENTER: LatLon = tileLatLon(TILE.x, TILE.y, 0.5, 0.5);

/** The key streets, end to end, in metres around the pin (x east, y north). */
export const STREETS: Record<string, [Pt, Pt]> = {
  'North Road': [{ x: -480, y: 250 }, { x: 480, y: 250 }],
  'South Road': [{ x: -480, y: -250 }, { x: 480, y: -250 }],
  'West Street': [{ x: -250, y: -480 }, { x: -250, y: 480 }],
  'East Street': [{ x: 250, y: -480 }, { x: 250, y: 480 }],
};

const EXTENT = 4096;
const project = makeProjection(CENTER);
const nw = project(tileLatLon(TILE.x, TILE.y, 0, 0));
const se = project(tileLatLon(TILE.x, TILE.y, 1, 1));

const toTile = (p: Pt) => ({
  x: Math.round(((p.x - nw.x) / (se.x - nw.x)) * EXTENT),
  y: Math.round(((p.y - nw.y) / (se.y - nw.y)) * EXTENT),
});

interface Feature {
  /** One point, or a line. */
  pts: Pt[];
  props: Record<string, string>;
}

/** Writes one layer in the Mapbox Vector Tile format (version 2). */
function writeLayer(layer: { name: string; features: Feature[] }, pbf: PbfWriter): void {
  const keys: string[] = [];
  const values: string[] = [];
  const index = (list: string[], s: string) => (list.includes(s) ? list.indexOf(s) : list.push(s) - 1);

  pbf.writeVarintField(15, 2);
  pbf.writeStringField(1, layer.name);
  for (const f of layer.features) {
    const tags = Object.entries(f.props).flatMap(([k, v]) => [index(keys, k), index(values, v)]);
    const zigzag = (n: number) => (n << 1) ^ (n >> 31);
    // MoveTo (command 1) the first point, then LineTo (command 2) the rest, each as a step from the last.
    const geometry: number[] = [];
    let last = { x: 0, y: 0 };
    f.pts.map(toTile).forEach((p, i) => {
      if (i === 0) geometry.push((1 << 3) | 1);
      if (i === 1) geometry.push(((f.pts.length - 1) << 3) | 2);
      geometry.push(zigzag(p.x - last.x), zigzag(p.y - last.y));
      last = p;
    });
    pbf.writeMessage(2, (_, w) => {
      w.writePackedVarint(2, tags);
      w.writeVarintField(3, f.pts.length > 1 ? 2 : 1);
      w.writePackedVarint(4, geometry);
    }, f);
  }
  for (const k of keys) pbf.writeStringField(3, k);
  for (const v of values) pbf.writeMessage(4, (s, w) => w.writeStringField(1, s), v);
  pbf.writeVarintField(5, EXTENT);
}

/** The tile as a data URL, which stands in for the tile server's URL template. */
export function tileDataUrl(): string {
  const streets = Object.entries(STREETS);
  const layers = [
    {
      name: 'transportation',
      features: [
        ...streets.map(([, pts]) => ({ pts, props: { class: 'tertiary' } })),
        // An alley, which is never asked for.
        { pts: [{ x: -250, y: 0 }, { x: 250, y: 0 }], props: { class: 'minor' } },
      ],
    },
    { name: 'transportation_name', features: streets.map(([name, pts]) => ({ pts, props: { class: 'tertiary', name } })) },
    {
      name: 'poi',
      features: [{ pts: [{ x: 60, y: 120 }], props: { class: 'railway', subclass: 'station', name: 'Central' } }],
    },
  ];
  const pbf = new PbfWriter();
  for (const layer of layers) pbf.writeMessage(3, writeLayer, layer);
  return `data:application/x-protobuf;base64,${btoa(String.fromCharCode(...pbf.finish()))}`;
}
