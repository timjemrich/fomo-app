// What sort of night an event is, read from its own words. Used to build ideas around it and to pick its card's color.
import type { EventItem } from './data';
export type Kind = 'club' | 'rooftop' | 'cocktail' | 'live' | 'fireworks' | 'pool' | 'boat' | 'comedy' | 'theater' | 'run' | 'wellness' | 'festival' | 'beach' | 'dinner' | 'community' | 'games';
export const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 33 + c.charCodeAt(0)) % 100003; return h; };
const pick = (id: string, list: Kind[]) => list[hash(id) % list.length];

// First match wins, most specific first.
const RULES: [RegExp, Kind][] = [
  [/\byacht|\bcruise|\bboat\b/i, 'boat'], [/\bpool(side)?\b/i, 'pool'], [/\b5k\b|\b10k\b|marathon|fun run|bike ride|\bride\b/i, 'run'],
  [/comedy|comedian|stand[- ]?up/i, 'comedy'], [/ballet|nutcracker|cinderella|musical\b|opera\b|orchestra|symphony|cirque|waltz|broadway/i, 'theater'],
  [/trivia|bingo|game night|karaoke|mahjong|puzzle|chess|commander night/i, 'games'], [/yoga|pilates|sound bath|breathwork|wellness|meditat/i, 'wellness'], [/bazaar|\bmarket\b|\bfair\b|artisans/i, 'community'],
  [/fireworks/i, 'fireworks'], [/rooftop|roof top|sunset/i, 'rooftop'], [/dinner|brunch|prix fixe|tasting|supper/i, 'dinner'], [/speakeasy|cocktail|prohibition|casino|jazz|bossa/i, 'cocktail'],
];
export function kindOf(e: Pick<EventItem, 'id' | 'title' | 'lineup' | 'category' | 'venue'>): Kind {
  const text = e.title + ' ' + e.lineup.join(' ');
  for (const [re, s] of RULES) if (re.test(text)) return s;
  if (/new year|\bnye\b|countdown/i.test(text)) return pick(e.id, ['fireworks', 'club', 'cocktail', 'festival']);
  switch (e.category) {
    case 'run': return 'run'; case 'wellness': return 'wellness'; case 'community': return 'community'; case 'festival': return 'festival';
    case 'dj': return pick(e.id, ['club', 'club', 'festival']);
    case 'live': return /arena|courtyard|amphitheat|stadium/i.test(e.venue) ? 'festival' : 'live';
    case 'party': return pick(e.id, ['club', 'cocktail', 'rooftop']);
    default: return /museum|galler/i.test(e.venue) ? 'community' : 'cocktail';
  }
}
