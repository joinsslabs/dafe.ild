// Data-driven game content: items, recipes, shops, careers, vehicles, phrases.
import { BLOCKS, BLOCK_DEFS } from './blocks.js';
import { OBJECTS, OBJECT_DEFS } from './objects.js';

const F = (name, icon, price, o) => ({ name, icon, price, ...o });
export const ITEMS = {
  flour: F('Flour', '🌾', 3), egg: F('Eggs', '🥚', 3), milk: F('Milk', '🥛', 3), butter: F('Butter', '🧈', 4), tomato: F('Tomatoes', '🍅', 3), cheese: F('Cheese', '🧀', 5),
  rice: F('Rice', '🍚', 3), chicken: F('Chicken', '🍗', 7), pepper: F('Peppers', '🌶️', 2), plantain: F('Plantain', '🍌', 3), lettuce: F('Lettuce', '🥬', 2), berries: F('Berries', '🫐', 4), wheat: F('Wheat', '🌾', 2), apple: F('Apple', '🍎', 3, { energy: 8 }),
  pancakes: F('Pancakes', '🥞', 22, { energy: 35 }), omelette: F('Cheese omelette', '🍳', 20, { energy: 32 }), pizza: F('Pizza', '🍕', 34, { energy: 48 }), jollof: F('Jollof rice', '🍛', 42, { energy: 60 }), salad: F('Garden salad', '🥗', 16, { energy: 24 }), pie: F('Berry pie', '🥧', 32, { energy: 42 }), dodo: F('Fried plantain', '🍌', 14, { energy: 22 }), bread: F('Fresh bread', '🍞', 14, { energy: 24 }),
  rose: F('Rose oil', '🌹', 8, { note: '#f0658f' }), citrus: F('Citrus zest', '🍊', 6, { note: '#ffb03a' }), vanilla: F('Vanilla', '🍦', 7, { note: '#f3dfa8' }), lavender: F('Lavender', '💜', 6, { note: '#a67be8' }), cedar: F('Cedarwood', '🌲', 7, { note: '#a8734a' }), ocean: F('Sea breeze', '🌊', 7, { note: '#5bbfe0' }), jasmine: F('Jasmine', '🌼', 8, { note: '#fff0b8' }), oud: F('Oud', '🪵', 14, { note: '#6d4630' }),
  bottle: F('Glass bottle', '🧴', 6),
};
for (const d of BLOCK_DEFS) ITEMS['b:' + d.id] = { name: d.name, icon: '🧱', price: d.price, block: d.id };
for (const d of OBJECT_DEFS) ITEMS['f:' + d.key] = { name: d.name, icon: '🪑', price: d.price, object: d.key };

/** step kinds: tap = do it promptly; time = wait, then act when the dial is in the green (server measures both). */
export const RECIPES = {
  bread: { out: 'bread', needs: { flour: 2, butter: 1 }, xp: 8, steps: [{ do: 'Knead the dough', kind: 'tap' }, { do: 'Bake until golden', kind: 'time', secs: 4 }] },
  pancakes: { out: 'pancakes', needs: { flour: 1, egg: 1, milk: 1 }, xp: 10, steps: [{ do: 'Whisk the batter', kind: 'tap' }, { do: 'Pour into the pan', kind: 'tap' }, { do: 'Flip at the right moment', kind: 'time', secs: 3 }] },
  omelette: { out: 'omelette', needs: { egg: 2, cheese: 1 }, xp: 10, steps: [{ do: 'Beat the eggs', kind: 'tap' }, { do: 'Fold when set', kind: 'time', secs: 3 }] },
  salad: { out: 'salad', needs: { lettuce: 1, tomato: 1 }, xp: 6, steps: [{ do: 'Wash the leaves', kind: 'tap' }, { do: 'Slice the tomatoes', kind: 'tap' }] },
  dodo: { out: 'dodo', needs: { plantain: 2 }, xp: 7, steps: [{ do: 'Slice the plantain', kind: 'tap' }, { do: 'Fry until golden', kind: 'time', secs: 3 }] },
  pizza: { out: 'pizza', needs: { flour: 2, tomato: 1, cheese: 1 }, xp: 14, steps: [{ do: 'Stretch the dough', kind: 'tap' }, { do: 'Add the toppings', kind: 'tap' }, { do: 'Take it out of the oven', kind: 'time', secs: 5 }] },
  jollof: { out: 'jollof', needs: { rice: 2, tomato: 2, pepper: 1, chicken: 1 }, xp: 18, steps: [{ do: 'Blend tomatoes and peppers', kind: 'tap' }, { do: 'Fry the sauce', kind: 'time', secs: 3 }, { do: 'Stir in the rice', kind: 'tap' }, { do: 'Steam to perfection', kind: 'time', secs: 5 }] },
  pie: { out: 'pie', needs: { flour: 1, butter: 1, berries: 2 }, xp: 13, steps: [{ do: 'Roll the pastry', kind: 'tap' }, { do: 'Fill with berries', kind: 'tap' }, { do: 'Bake until bubbling', kind: 'time', secs: 4 }] },
};
export const TIME_WINDOW = 0.9; // seconds either side counted as "perfect"

export const PERFUME = {
  notes: ['rose', 'citrus', 'vanilla', 'lavender', 'cedar', 'ocean', 'jasmine', 'oud'],
  bottles: ['Tall', 'Round', 'Square', 'Teardrop'],
  colors: ['#f5a9c4', '#86c8f0', '#93dcb8', '#f9d85e', '#b9a3ea', '#2c303a'],
  first: ['Midnight', 'Golden', 'Velvet', 'Ocean', 'Sunrise', 'Secret', 'Royal', 'Wild', 'Silver', 'Lagos'],
  second: ['Bloom', 'Breeze', 'Garden', 'Dream', 'Ember', 'Rain', 'Crown', 'Journey', 'Muse', 'Glow'],
  labels: ['✦', '♛', '❀', '☾', '♥', '☀'],
};
/** Well-matched trios sell for more. */
export function perfumeValue(notes) {
  const base = notes.reduce((s, n) => s + ITEMS[n].price, 0), k = [...new Set(notes)].sort().join('+');
  const combos = { 'jasmine+rose+vanilla': 2.4, 'citrus+jasmine+ocean': 2.3, 'cedar+oud+vanilla': 2.4, 'citrus+lavender+ocean': 2.1, 'cedar+lavender+rose': 2 };
  return Math.round((base + 6) * (combos[k] ?? (new Set(notes).size === 3 ? 1.6 : 1.2)));
}

const food = ['flour', 'egg', 'milk', 'butter', 'tomato', 'cheese', 'rice', 'chicken', 'pepper', 'plantain', 'lettuce', 'berries', 'apple'];
export const SHOPS = {
  market: { name: 'Groceries', sells: food }, plaza: { name: 'Market stall', sells: food },
  restaurant: { name: 'Menu', sells: ['pancakes', 'omelette', 'pizza', 'jollof', 'salad', 'pie', 'dodo'] },
  perfumery: { name: 'Fragrance ingredients', sells: [...PERFUME.notes, 'bottle'] },
  furniture: { name: 'Home store', sells: OBJECT_DEFS.map(d => 'f:' + d.key) },
  dealer: { name: 'Vehicles', vehicles: true }, farm: { name: 'Farm shop', sells: ['wheat', 'egg', 'milk', 'apple', 'berries'] },
};
export const SELL_RATE = 0.6;

const V = (name, kind, dims, color, speed, accel, turn, seats, price, o) => ({ name, kind, dims, color, speed, accel, turn, seats, price, ...o });
/** dims: width, height, length. speed: blocks/s. */
export const VEHICLES = {
  city: V('City hatch', 'car', [1.9, 1.5, 3.6], '#ff8a5c', 18, 9, 2.0, 4, 900),
  saloon: V('Saloon', 'car', [2, 1.5, 4.4], '#4a77b8', 22, 11, 1.9, 4, 1800),
  sport: V('Sports coupe', 'car', [2.1, 1.2, 4.4], '#e8433f', 32, 18, 2.1, 2, 5200),
  lux: V('Luxury SUV', 'car', [2.3, 1.9, 5], '#2c303a', 25, 12, 1.7, 4, 6800),
  taxi: V('Taxi', 'car', [2, 1.5, 4.4], '#ffd23f', 22, 11, 1.9, 4, 1600, { beacon: '#ffffff' }),
  van: V('Delivery van', 'van', [2.2, 2.3, 5], '#f4f3ef', 19, 8, 1.6, 2, 2400),
  truck: V('Pickup truck', 'pickup', [2.3, 1.9, 5.2], '#3b7a57', 20, 9, 1.6, 2, 2600),
  bus: V('City bus', 'bus', [2.6, 2.9, 9], '#d9443f', 16, 6, 1.1, 8, 9000),
  police: V('Police car', 'car', [2, 1.5, 4.4], '#2f4672', 28, 15, 2.0, 4, 4000, { beacon: '#4a9dff' }),
  ambulance: V('Ambulance', 'van', [2.3, 2.5, 5.4], '#ffffff', 24, 11, 1.7, 4, 5000, { beacon: '#ff4a4a' }),
  fire: V('Fire engine', 'bus', [2.6, 2.7, 7.5], '#c4282d', 20, 8, 1.3, 4, 8000, { beacon: '#ff4a4a' }),
  bike: V('Bicycle', 'bike', [.6, 1.1, 1.8], '#4fa7a0', 10, 7, 2.8, 1, 120),
  moto: V('Motorcycle', 'bike', [.8, 1.2, 2.2], '#2c303a', 28, 17, 2.4, 2, 1500),
};
export const PAINTS = ['#e8433f', '#ff8a5c', '#ffd23f', '#4fa544', '#4fa7a0', '#4a77b8', '#9b6be0', '#f5a9c4', '#f4f3ef', '#8f96a0', '#2c303a'];

/** mission steps: visit n places of a kind and hold E; have = hand over an item; build = place blocks; ride = arrive in a vehicle. */
export const CAREERS = {
  doctor: { name: 'Doctor', icon: '🩺', at: 'hospital', uniform: '#ffffff', missions: [{ name: 'Morning rounds', pay: 90, steps: [{ go: 'hospital', n: 1, verb: 'Collect patient charts', secs: 2 }, { go: 'house', n: 3, verb: 'Check on patient', secs: 3 }, { go: 'hospital', n: 1, verb: 'File your report', secs: 2 }] }] },
  nurse: { name: 'Nurse', icon: '💉', at: 'hospital', uniform: '#8fd4ee', missions: [{ name: 'School health day', pay: 75, steps: [{ go: 'hospital', n: 1, verb: 'Pack a care kit', secs: 2 }, { go: 'school', n: 2, verb: 'Run health checks', secs: 4 }] }] },
  teacher: { name: 'Teacher', icon: '📚', at: 'school', uniform: '#3b7a57', missions: [{ name: 'Field trip', pay: 80, steps: [{ go: 'school', n: 1, verb: 'Gather the class', secs: 2 }, { go: 'park', n: 2, verb: 'Teach a nature lesson', secs: 4 }, { go: 'school', n: 1, verb: 'Mark homework', secs: 3 }] }] },
  police: { name: 'Police officer', icon: '👮', at: 'police', uniform: '#2f4672', missions: [{ name: 'Community patrol', pay: 95, steps: [{ go: 'police', n: 1, verb: 'Sign in', secs: 1 }, { go: 'shop', n: 3, verb: 'Talk to the shopkeeper', secs: 3 }, { go: 'park', n: 1, verb: 'Check the park', secs: 3 }] }] },
  fire: { name: 'Firefighter', icon: '🚒', at: 'fire', uniform: '#c4282d', missions: [{ name: 'Fire safety run', pay: 110, steps: [{ go: 'fire', n: 1, verb: 'Suit up', secs: 2 }, { go: 'house', n: 2, verb: 'Put out the kitchen smoke', secs: 5 }, { go: 'fire', n: 1, verb: 'Refill the engine', secs: 2 }] }] },
  farmer: { name: 'Farmer', icon: '🌾', at: 'farm', uniform: '#8a5a38', missions: [{ name: 'Harvest to market', pay: 85, steps: [{ go: 'farm', n: 2, verb: 'Harvest the wheat', secs: 4 }, { go: 'market', n: 1, verb: 'Deliver the crop', secs: 2 }] }] },
  chef: { name: 'Chef', icon: '👨‍🍳', at: 'restaurant', uniform: '#ffffff', missions: [{ name: 'Special of the day', pay: 100, steps: [{ go: 'restaurant', n: 1, verb: 'Read the order', secs: 1 }, { have: 'pancakes', verb: 'Cook pancakes and serve them', at: 'restaurant' }] }, { name: 'Jollof night', pay: 170, steps: [{ have: 'jollof', verb: 'Cook jollof rice and serve it', at: 'restaurant' }] }] },
  builder: { name: 'Builder', icon: '👷', at: 'cityhall', uniform: '#ffd23f', missions: [{ name: 'Community build', pay: 100, steps: [{ go: 'cityhall', n: 1, verb: 'Collect the plans', secs: 2 }, { build: 60, verb: 'Place blocks anywhere you can build' }, { go: 'cityhall', n: 1, verb: 'Get sign-off', secs: 2 }] }] },
  architect: { name: 'Architect', icon: '📐', at: 'office', uniform: '#3b3f4a', missions: [{ name: 'New landmark', pay: 160, steps: [{ go: 'plot', n: 1, verb: 'Survey the site', secs: 4 }, { build: 150, verb: 'Build your design' }, { go: 'office', n: 1, verb: 'Present to the client', secs: 3 }] }] },
  taxi: { name: 'Taxi driver', icon: '🚕', at: 'depot', uniform: '#ffd23f', missions: [{ name: 'Two fares', pay: 110, steps: [{ go: 'house', n: 1, ride: true, verb: 'Pick up a passenger', secs: 1 }, { go: 'office', n: 1, ride: true, verb: 'Drop them at work', secs: 1 }, { go: 'home', n: 1, ride: true, verb: 'Pick up a passenger', secs: 1 }, { go: 'restaurant', n: 1, ride: true, verb: 'Drop them at lunch', secs: 1 }] }] },
  delivery: { name: 'Delivery driver', icon: '📦', at: 'depot', uniform: '#b5533c', missions: [{ name: 'Parcel round', pay: 95, steps: [{ go: 'depot', n: 1, verb: 'Load the parcels', secs: 2 }, { go: 'house', n: 4, verb: 'Deliver a parcel', secs: 1 }] }] },
  mechanic: { name: 'Mechanic', icon: '🔧', at: 'dealer', uniform: '#4a5a72', missions: [{ name: 'Fleet service', pay: 90, steps: [{ go: 'dealer', n: 1, verb: 'Grab the toolbox', secs: 2 }, { go: 'depot', n: 1, verb: 'Service the buses', secs: 5 }, { go: 'fire', n: 1, verb: 'Tune the fire engine', secs: 5 }] }] },
};
export const POI_GROUPS = { shop: ['market', 'restaurant', 'perfumery', 'furniture'] };
export const poiMatches = (kind, want) => kind === want || !!POI_GROUPS[want]?.includes(kind);
export const levelOf = (xp) => 1 + Math.floor(Math.sqrt(xp / 40));

/** All player-to-player chat is chosen from this list; no free text is ever sent. */
export const PHRASES = ['Hello! 👋', 'Come and see this!', 'Follow me', 'Want to build together?', 'Great build! 🏡', 'Thank you! 💛', 'Yes', 'No', 'Need a lift? 🚗', 'Let’s cook 🍳', 'Meet at the plaza', 'Be right back', 'Well done! 🎉', 'Sorry!', 'Good night 🌙', 'Goodbye!'];
export const EMOTES = ['wave', 'dance', 'cheer', 'sit'];

export const LOOK = {
  skin: ['#ffe0c2', '#f1c59c', '#d9a272', '#b57a4c', '#8a5633', '#5e3a24'], hair: ['#2a1d18', '#5a3825', '#a8683a', '#e6bf6a', '#c9452e', '#8f96a0', '#5b8dd6', '#f27db0'],
  hairStyle: ['Short', 'Long', 'Afro', 'Bun', 'Spiky', 'Braids', 'None'], eyes: ['#3a2a20', '#4a77b8', '#3b7a57', '#7a5a9e'],
  color: ['#ff8a5c', '#e8433f', '#ffd23f', '#4fa544', '#4fa7a0', '#4a77b8', '#9b6be0', '#f5a9c4', '#f4f3ef', '#8f96a0', '#2c303a', '#8a5a38'],
  hat: ['None', 'Cap', 'Beanie', 'Sun hat', 'Crown'], glasses: ['None', 'Round', 'Shades'], bottom: ['Trousers', 'Shorts', 'Skirt'],
};
export const LOOK_DEFAULT = { skin: 3, hair: 0, hairStyle: 0, eyes: 0, top: 0, legs: 5, shoes: 8, hat: 0, hatColor: 1, glasses: 0, bottom: 0 };
/** A different starting look for every new player. */
export const randomLook = () => { const r = (a) => (Math.random() * a.length) | 0; return cleanLook({ skin: r(LOOK.skin), hair: r(LOOK.hair.slice(0, 5)), hairStyle: r(LOOK.hairStyle.slice(0, 6)), eyes: r(LOOK.eyes), top: r(LOOK.color), legs: r(LOOK.color), shoes: r(LOOK.color) }); };
/** Clamp any submitted appearance to legal catalogue indexes. */
export function cleanLook(l) {
  const max = { skin: LOOK.skin, hair: LOOK.hair, hairStyle: LOOK.hairStyle, eyes: LOOK.eyes, top: LOOK.color, legs: LOOK.color, shoes: LOOK.color, hat: LOOK.hat, hatColor: LOOK.color, glasses: LOOK.glasses, bottom: LOOK.bottom };
  return Object.fromEntries(Object.entries(max).map(([k, a]) => [k, Number.isInteger(l?.[k]) && l[k] >= 0 && l[k] < a.length ? l[k] : LOOK_DEFAULT[k]]));
}
export const itemName = (id, designs) => ITEMS[id]?.name ?? designs?.[id]?.name ?? id;
export const objectLabel = (t) => OBJECTS[t]?.name; export const blockLabel = (id) => BLOCKS[id]?.name;
