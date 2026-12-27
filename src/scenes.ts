// Which picture goes with an event or a place. These are FOMO's own drawings, not photos of the venue.
// A venue's own photo can replace its drawing later: this is the only file that decides.
import type { EventItem, Venue } from './data';
export type Scene = 'club' | 'rooftop' | 'cocktail' | 'live' | 'fireworks' | 'pool' | 'boat' | 'comedy' | 'theater' | 'run' | 'wellness' | 'festival' | 'beach' | 'dinner' | 'community';
export const sceneUrl = (s: Scene) => `/scenes/${s}.jpg`;
export const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 33 + c.charCodeAt(0)) % 100003; return h; };
const pick = (id: string, list: Scene[]) => list[hash(id) % list.length];

// First match wins, most specific first.
const RULES: [RegExp, Scene][] = [
  [/\byacht|\bcruise|\bboat\b/i, 'boat'], [/\bpool(side)?\b/i, 'pool'], [/\b5k\b|\b10k\b|marathon|fun run|bike ride|\bride\b/i, 'run'],
  [/comedy|comedian|stand[- ]?up/i, 'comedy'], [/ballet|nutcracker|cinderella|musical\b|opera\b|orchestra|symphony|cirque|waltz|broadway/i, 'theater'],
  [/yoga|pilates|sound bath|breathwork|wellness|meditat/i, 'wellness'], [/bazaar|\bmarket\b|\bfair\b|artisans/i, 'community'],
  [/fireworks/i, 'fireworks'], [/rooftop|roof top|sunset/i, 'rooftop'], [/dinner|brunch|prix fixe|tasting|supper/i, 'dinner'], [/speakeasy|cocktail|prohibition|casino|jazz|bossa/i, 'cocktail'],
];
export function sceneFor(e: Pick<EventItem, 'id' | 'title' | 'lineup' | 'category' | 'venue'>): Scene {
  const text = e.title + ' ' + e.lineup.join(' ');
  for (const [re, s] of RULES) if (re.test(text)) return s;
  if (/new year|\bnye\b|countdown/i.test(text)) return pick(e.id, ['fireworks', 'club', 'cocktail', 'festival']);
  switch (e.category) {
    case 'run': return 'run'; case 'wellness': return 'wellness'; case 'community': return 'community'; case 'festival': return 'festival';
    case 'dj': return pick(e.id, ['club', 'club', 'festival']);
    case 'live': return /arena|courtyard|amphitheat|stadium/i.test(e.venue) ? 'festival' : 'live';
    case 'party': return pick(e.id, ['club', 'cocktail', 'rooftop']);
    default: return 'festival';
  }
}
export function venueScene(v: Pick<Venue, 'id' | 'name' | 'kind' | 'type'>): Scene {
  const t = v.name + ' ' + v.kind;
  if (/roof|\bedge\b|sky/i.test(t)) return 'rooftop';
  if (/comedy|improv/i.test(t)) return 'comedy';
  if (/theat(er|re)|\bhall\b/i.test(t)) return 'theater';
  if (/yacht|marina|starship/i.test(t)) return 'boat';
  if (v.type === 'club' || v.type === 'afters') return 'club';
  if (/arena|amphitheat|courtyard/i.test(t)) return 'festival';
  if (/brew|tap\b|taproom|saloon|music|smokehouse|\bpub\b/i.test(t)) return 'live';
  if (/beach|tiki|\bpier\b/i.test(t)) return 'beach';
  if (/\bpark\b/i.test(t)) return 'community';
  return pick(v.id, ['cocktail', 'cocktail', 'live']);
}
// The same drawing never sits twice in exactly the same way: it is framed and flipped a little differently each time.
export const framing = (id: string) => { const h = hash(id); return { objectPosition: `${30 + (h % 41)}% ${35 + ((h >> 3) % 31)}%`, transform: `scale(${(h % 2 ? -1 : 1) * (1.04 + ((h >> 5) % 12) / 100)}, ${1.04 + ((h >> 5) % 12) / 100})` }; };
