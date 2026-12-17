// Which venues show on the map, and from which zoom level.
//
// Every venue is given two zoom levels once, from its place on the earth and its rank: the zoom from which its icon shows
// and the zoom from which its name shows. Nothing here looks at the screen, so moving the map never changes the answer:
// the same spot at the same zoom always shows the same venues. Zooming in can only add venues, zooming out only removes
// them, lowest rank first.
//
// A venue appears at the first zoom where it no longer touches any higher-ranked venue that is showing. Distances between
// venues double with every zoom level, so that zoom is worked out directly; nothing is recalculated while the map moves.

export interface PinIn {
  id: string; lng: number; lat: number;
  score: number;      // higher shows first: crowd level, friends there, an event tonight, clubs
  always: boolean;    // close friends are there, or it is a favorite: on the map at every zoom
  busy: boolean;      // not quiet: its name may show at any zoom
  event: boolean;     // something is on tonight
  w: number; h: number;   // size of the pin with its name, in screen points
}
export interface PinPlan { minZ: number; labelZ: number; }

const DOT = 40;            // room an icon needs, in screen points
const PAD_X = 6, PAD_Y = 4;   // extra air between two names
const WORLD = 512;         // screen points across the whole world at zoom 0
export const STREET = 16.5;   // by this zoom every venue shows, even two in the same building
const NAME_FROM = 13.4;    // quiet venues only show their name from neighbourhood level
// Quiet venues come in by rank as you zoom: the first few at any zoom, then more at each step.
const QUIET_STEPS: [number, number][] = [[10, 0], [40, 11.4], [120, 12.4], [320, 13.2], [Infinity, 13.9]];

const mx = (lng: number) => (lng + 180) / 360 * WORLD;
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2 * WORLD;
// A fixed, evenly spread number per venue: breaks ties between equally ranked venues the same way every time.
const tie = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
// The zoom at which two things stop touching: they are clear once they are w apart sideways or h apart up-and-down.
const clear = (dx: number, dy: number, w: number, h: number) => Math.min(dx > 0 ? Math.log2(w / dx) : Infinity, dy > 0 ? Math.log2(h / dy) : Infinity);

export function planPins(list: PinIn[]): Map<string, PinPlan> {
  const order = list.map(p => ({ p, x: mx(p.lng), y: my(p.lat), t: tie(p.id), minZ: 0, labelZ: 0 }))
    .sort((a, b) => b.p.score - a.p.score || a.t - b.t || (a.p.id < b.p.id ? -1 : 1));
  let quiet = 0;
  for (let i = 0; i < order.length; i++) {
    const a = order[i], p = a.p;
    let floor = 0;
    if (!p.always && !p.busy) { const rank = quiet++; floor = p.event ? Math.min(10.5, QUIET_STEPS.find(s => rank < s[0])![1]) : QUIET_STEPS.find(s => rank < s[0])![1]; }
    let minZ = floor, labelZ = p.busy || p.always ? 0 : NAME_FROM;
    // Anything further away than this in either direction cannot change the answer, so it is skipped without any maths.
    let reach = 250 / 2 ** Math.min(minZ, labelZ), was = Math.min(minZ, labelZ);
    for (let j = 0; j < i; j++) {
      const b = order[j], dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
      if (dx >= reach || dy >= reach) continue;
      // my icon against their icon, and against their name once it shows
      const dd = clear(dx, dy, DOT, DOT); if (dd > b.minZ && dd > minZ) minZ = dd;
      const dl = clear(dx, dy, (DOT + b.p.w) / 2, (DOT + b.p.h) / 2); if (dl > b.labelZ && dl > minZ) minZ = dl;
      // my name against their icon, and against their name
      const ld = clear(dx, dy, (p.w + DOT) / 2, (p.h + DOT) / 2); if (ld > b.minZ && ld > labelZ) labelZ = ld;
      const ll = clear(dx, dy, (p.w + b.p.w) / 2 + PAD_X, (p.h + b.p.h) / 2 + PAD_Y); if (ll > b.labelZ && ll > labelZ) labelZ = ll;
      const now = Math.min(minZ, labelZ); if (now !== was) { was = now; reach = 250 / 2 ** now; }
    }
    a.minZ = p.always ? 0 : Math.min(minZ, STREET);
    a.labelZ = Math.max(a.minZ, Math.min(labelZ, STREET + 2));
  }
  return new Map(order.map(a => [a.p.id, { minZ: a.minZ, labelZ: a.labelZ }]));
}
