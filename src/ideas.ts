// Things to do that are not on any calendar: date nights, plans for a group, easy nights.
// Some are built from a real event on that day ("dinner, then the show"); the rest use places that are always there.
import type { EventItem } from './data';
import { hash, kindOf, type Kind as Scene } from './scenes';
export interface Idea { id: string; mood: string; title: string; steps: string[]; event?: EventItem; }

const EVERGREEN: Idea[] = [
  { id: 'river', mood: 'Date night', title: 'Walk the river, stop wherever sounds good', steps: ['Start on the Riverwalk as the lights come on.', 'Follow the music. First place that sounds good wins.', 'One drink each, then swap: they pick the next stop.'] },
  { id: 'sunset', mood: 'Date night', title: 'Shoes off, sunset on the sand', steps: ['Get to the beach half an hour before the sun goes down.', 'Bring something cold and one blanket.', 'Stay for the ten minutes after. That is the good part.'] },
  { id: 'crawl', mood: 'With the crew', title: 'Ybor, one street, no plan', steps: ['Meet on Seventh Avenue.', 'Everyone picks one door. No vetoes.', 'Last one standing buys the late-night slice.'] },
  { id: 'dress', mood: 'Date night', title: 'Dress up for no reason', steps: ['Book the place you keep saying you will try.', 'Phones stay in pockets until dessert.', 'Finish somewhere with a view.'] },
  { id: 'stage', mood: 'Try something', title: 'See a band you have never heard of', steps: ['Open the map and find live music near you.', 'No listening ahead of time.', 'If you like them, buy the shirt.'] },
  { id: 'hall', mood: 'With the crew', title: 'Six people, six dishes, one table', steps: ['Pick a food hall. Everyone goes to a different counter.', 'Put it all in the middle.', 'Vote. The winner chooses where you go next.'] },
  { id: 'bayshore', mood: 'Easy day', title: 'Early miles, big breakfast', steps: ['Bayshore before it gets hot.', 'Go as slow as the slowest friend.', 'Breakfast is the point.'] },
  { id: 'laugh', mood: 'Date night', title: 'A first date where nobody has to talk', steps: ['Find a comedy show. Sit close, not front row.', 'You will know by the first laugh.', 'Talk about it over a drink after.'] },
  { id: 'pier', mood: 'Easy day', title: 'Slow afternoon on the pier', steps: ['Walk out to the end of the St. Pete Pier.', 'Sit down. Do nothing for twenty minutes.', 'Dinner downtown when the lights come on.'] },
  { id: 'theme', mood: 'With the crew', title: 'One color, everybody commits', steps: ['Pick a color in the group chat.', 'Whoever forgets is on parking duty.', 'Go somewhere loud enough to deserve it.'] },
  { id: 'lastcall', mood: 'Date night', title: 'Two drinks at the quiet end of the bar', steps: ['Find a place the map says is Quiet.', 'Ask the bartender what they like making.', 'Leave while it is still good.'] },
];
const PAIR: { scenes: Scene[]; mood: string; title: (t: string) => string; steps: (t: string, v: string, time: string) => string[] }[] = [
  { scenes: ['live', 'cocktail', 'theater', 'comedy', 'games'], mood: 'Date night', title: t => `Dinner first, then ${t}`, steps: (t, v, time) => [`Eat somewhere near ${v}.`, `${t}${time === 'Time TBA' ? '' : `, ${time}`}.`, 'Dessert or one last drink. You decide on the walk out.'] },
  { scenes: ['club', 'festival', 'fireworks', 'pool'], mood: 'With the crew', title: t => `Get everyone out for ${t}`, steps: (t, v, time) => ['Meet at one place first so nobody walks in alone.', `${t} at ${v}${time === 'Time TBA' ? '' : `, ${time}`}.`, 'Check in when you get there so the rest can find you.'] },
  { scenes: ['rooftop', 'boat', 'beach'], mood: 'Date night', title: t => `Golden hour, then ${t}`, steps: (t, v, time) => ['Catch the sunset by the water.', `${t} at ${v}${time === 'Time TBA' ? '' : `, ${time}`}.`, 'Take the long way home.'] },
  { scenes: ['run', 'wellness', 'community'], mood: 'Easy day', title: t => `${t}, then a long lunch`, steps: (t, v, time) => [`${t} at ${v}${time === 'Time TBA' ? '' : `, ${time}`}.`, 'Find a table outside.', 'Nap. You earned it.'] },
];
// One idea built from that day's real events. It changes from day to day but stays the same all day.
export function ideaFrom(list: EventItem[], day: string): Idea | null {
  const fit = list.filter(e => e.title.length < 34); if (!fit.length) return null;
  const e = fit[hash(day) % fit.length], s = kindOf(e), p = PAIR.find(x => x.scenes.includes(s)); if (!p) return null;
  const t = e.title.replace(/\s*\(.*?\)\s*$/, '');
  return { id: 'day' + e.id, mood: p.mood, title: p.title(t), steps: p.steps(t, e.venue, e.time), event: e };
}
export const evergreen = (day: string): Idea[] => { const o = hash(day.slice(0, 7)) % EVERGREEN.length; return [...EVERGREEN.slice(o), ...EVERGREEN.slice(0, o)]; };
