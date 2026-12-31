// Citizens. The server only decides *where each citizen is heading*; everyone derives the walk from the shared clock.
import { rng } from './constants.js';
import { LOOK } from './catalog.js';
import { walkRoute } from './worldgen.js';

const FIRST = ['Ada', 'Tunde', 'Maya', 'Leo', 'Zara', 'Kofi', 'Ines', 'Noah', 'Amara', 'Ravi', 'Lena', 'Omar', 'Chioma', 'Felix', 'Yuki', 'Diego', 'Nia', 'Hugo', 'Fatima', 'Sam', 'Ebele', 'Tara', 'Musa', 'Ivy', 'Kemi', 'Jonas', 'Priya', 'Bola', 'Elsa', 'Dayo', 'Mina', 'Theo', 'Sade', 'Arlo', 'Wanda', 'Emeka', 'Rosa', 'Idris', 'Lola', 'Finn'];
const JOBS = { market: 'Shopkeeper', restaurant: 'Chef', perfumery: 'Perfumer', furniture: 'Home stylist', hospital: 'Doctor', school: 'Teacher', police: 'Police officer', fire: 'Firefighter', farm: 'Farmer', dealer: 'Mechanic', depot: 'Bus driver', cityhall: 'City clerk', office: 'Architect', plaza: 'Stall holder' };
const LINES = {
  Shopkeeper: ['Fresh tomatoes today! Perfect for pizza.', 'Tap my counter and pick what you need.'], Chef: ['Secret to jollof? Patience and pepper!', 'Flip the pancake when the dial turns green.'],
  Perfumer: ['Try rose, jasmine and vanilla together. Magic!', 'Every bottle tells a story.'], 'Home stylist': ['A rug makes any room feel like home.'], Doctor: ['Drink water and get some sleep!', 'We always need helpers on the ward.'],
  Teacher: ['Every big build starts with one block.', 'The library upstairs has the best books.'], 'Police officer': ['Lovely day for a walk around town.', 'Look both ways before you cross!'], Firefighter: ['Never leave the cooker on!'],
  Farmer: ['The wheat is golden this week.', 'Up before the sun, every day.'], Mechanic: ['That engine is purring.', 'Sports cars are fast. Bikes are fun!'], 'Bus driver': ['Next stop, Founders Plaza!'], 'City clerk': ['Have you seen the gold dome? Look up!'],
  Architect: ['Take the lift to the roof. What a view!', 'I love your building style.'], 'Stall holder': ['Fresh fruit! Come and see!'],
};
const HELLO = ['Hi there!', 'Good to see you!', 'Hello, neighbour!', 'Welcome to Reuteh City!'];

export function makeCitizens(pois, seed, count = 40) {
  const R = rng(seed + 99), pick = (a) => a[(R() * a.length) | 0], homes = pois.filter(p => p.kind === 'house'), works = pois.filter(p => JOBS[p.kind]), fun = pois.filter(p => ['park', 'plaza', 'restaurant', 'market'].includes(p.kind));
  return Array.from({ length: count }, (_, i) => {
    const work = works[i % works.length], job = JOBS[work.kind];
    return {
      id: 'n' + i, name: FIRST[i % FIRST.length], job, home: homes[(i * 7) % homes.length].id, work: work.id, fun: [pick(fun).id, pick(fun).id], shift: (R() - 0.5) * 1.6,
      side: (R() * 5 | 0) - 2, look: { skin: (R() * LOOK.skin.length) | 0, hair: (R() * 5) | 0, hairStyle: (R() * LOOK.hairStyle.length) | 0, eyes: (R() * 4) | 0, top: (R() * 12) | 0, legs: (R() * 12) | 0, shoes: (R() * 12) | 0, hat: R() < .2 ? 1 + ((R() * 3) | 0) : 0, hatColor: (R() * 12) | 0, glasses: R() < .2 ? 1 : 0, bottom: (R() * 3) | 0 },
      lines: [pick(HELLO), ...LINES[job]],
    };
  });
}
export function activityAt(n, hour) {
  const h = (hour - n.shift + 24) % 24;
  if (h < 7 || h >= 21.5) return ['home', n.home, 'sleep'];
  if (h < 8) return ['fun', n.fun[0], 'stroll'];
  if (h < 17) return ['work', n.work, 'work'];
  if (h < 19.5) return ['fun', n.fun[1], 'relax'];
  return ['home', n.home, 'home'];
}
export const NPC_SPEED = 2.4;
/** Route for a citizen going from [x,z] to a poi: pavement to the door, then in to the spot. */
export function planTo(n, from, poi, act, clock, instant) {
  const spot = [poi.spot[0] + 0.5 + (act === 'home' || act === 'sleep' ? 0 : n.side * 0.9), poi.spot[2] + 0.5];
  const door = [poi.x + 0.5, poi.z + 0.5];
  const pts = instant ? [spot] : [...walkRoute(from[0], from[1], door[0], door[1]), spot];
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return { id: n.id, act, y: poi.y, t0: Math.round(clock * 100) / 100, len, pts: pts.map(p => p.map(v => Math.round(v * 100) / 100)) };
}
export function placeOnRoute(plan, clock) {
  let d = Math.max(0, (clock - plan.t0) * NPC_SPEED);
  const p = plan.pts;
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dz);
    if (d < l) return { x: p[i - 1][0] + (dx * d) / l, z: p[i - 1][1] + (dz * d) / l, yaw: Math.atan2(dx, dz), walking: true };
    d -= l;
  }
  const e = p[p.length - 1];
  return { x: e[0], z: e[1], yaw: Math.PI, walking: false };
}
