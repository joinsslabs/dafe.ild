// Furniture & prop catalogue. Adding an entry here is all it takes to add an object to the game.
// size: [x,y,z] cells. Front faces +z at rot 0. parts: [x,y,z,w,h,d,colour,glow?] in local block units.
// use: interaction id handled by the common interaction system (sim/world.js `use`).
const W = '#c8935a', DK = '#6b4630', WH = '#f4f3ef', ST = '#c3cad3', BK = '#2c303a', GR = '#4fa544';
const legs = (w, h, d, c) => [[.06, 0, .06, .1, h, .1, c], [w - .16, 0, .06, .1, h, .1, c], [.06, 0, d - .16, .1, h, .1, c], [w - .16, 0, d - .16, .1, h, .1, c]];
const O = (key, name, cat, size, parts, o = {}) => ({ key, name, cat, size, parts, solid: true, price: 20, ...o });

export const OBJECT_DEFS = [
  O('door', 'Wooden door', 'Doors', [1, 2, 1], [[0, 0, .4, 1, 2, .16, '#8a5a38'], [.14, 1.1, .38, .72, .7, .2, '#a87148'], [.14, .2, .38, .72, .7, .2, '#a87148'], [.82, .95, .34, .08, .12, .28, '#e8c65a']], { use: 'toggle', label: 'Open / close', thin: true }),
  O('glass_door', 'Glass door', 'Doors', [1, 2, 1], [[0, 0, .42, .1, 2, .14, BK], [.9, 0, .42, .1, 2, .14, BK], [.1, 1.9, .42, .8, .1, .14, BK], [.1, 0, .42, .8, .1, .14, BK], [.1, .1, .47, .8, 1.8, .04, '#a9d8ee'], [.78, .8, .36, .06, .5, .26, ST]], { use: 'toggle', label: 'Open / close', thin: true }),
  O('bed', 'Single bed', 'Bedroom', [1, 1, 2], [[0, 0, 0, 1, .28, 2, DK], [.04, .28, .06, .92, .22, 1.9, WH], [.03, .34, .62, .94, .2, 1.36, '#5b8dd6'], [.16, .5, .12, .68, .12, .38, '#ffffff'], [0, 0, 0, 1, .95, .08, DK]], { use: 'sleep', label: 'Sleep', price: 60 }),
  O('double_bed', 'Double bed', 'Bedroom', [2, 1, 2], [[0, 0, 0, 2, .28, 2, DK], [.05, .28, .06, 1.9, .22, 1.9, WH], [.04, .34, .64, 1.92, .2, 1.34, '#e07a6a'], [.16, .5, .12, .74, .12, .4, '#ffffff'], [1.1, .5, .12, .74, .12, .4, '#ffffff'], [0, 0, 0, 2, 1.1, .08, DK]], { use: 'sleep', label: 'Sleep', price: 110 }),
  O('wardrobe', 'Wardrobe', 'Bedroom', [2, 2, 1], [[0, 0, .1, 2, 2, .8, W], [.05, .08, .88, .92, 1.84, .06, '#dba871'], [1.03, .08, .88, .92, 1.84, .06, '#dba871'], [.86, .9, .93, .05, .3, .05, BK], [1.09, .9, .93, .05, .3, .05, BK]], { use: 'wardrobe', label: 'Change outfit', price: 90 }),
  O('sofa', 'Sofa', 'Living room', [3, 1, 1], [[0, .1, .05, 3, .36, .9, '#4f83b5'], [0, .3, .02, 3, .65, .26, '#446f9c'], [0, .3, .05, .28, .4, .9, '#446f9c'], [2.72, .3, .05, .28, .4, .9, '#446f9c'], [.34, .44, .3, 1.12, .12, .62, '#6c9dcb'], [1.54, .44, .3, 1.12, .12, .62, '#6c9dcb']], { use: 'sit', label: 'Sit', price: 80 }),
  O('armchair', 'Armchair', 'Living room', [1, 1, 1], [[0, .1, .05, 1, .36, .9, '#e2a63e'], [0, .3, .02, 1, .7, .24, '#cc9132'], [0, .3, .05, .18, .34, .9, '#cc9132'], [.82, .3, .05, .18, .34, .9, '#cc9132']], { use: 'sit', label: 'Sit', price: 45 }),
  O('coffee_table', 'Coffee table', 'Living room', [2, 1, 1], [[0, .4, .1, 2, .08, .8, W], ...legs(2, .4, 1, DK), [.7, .48, .35, .5, .06, .3, '#e07a6a']], { price: 30 }),
  O('tv', 'Television', 'Living room', [2, 2, 1], [[0, 0, .2, 2, .45, .6, DK], [.1, .6, .4, 1.8, 1.05, .1, BK], [.16, .66, .5, 1.68, .93, .02, '#3f7fc4'], [.8, .45, .35, .4, .2, .2, BK]], { use: 'toggle', label: 'Turn on / off', onColor: '#7fd6ff', price: 120 }),
  O('rug', 'Round rug', 'Living room', [3, 1, 2], [[.1, 0, .1, 2.8, .04, 1.8, '#e07a6a'], [.4, .04, .35, 2.2, .01, 1.3, '#f6e3cf']], { solid: false, price: 25 }),
  O('bookshelf', 'Bookshelf', 'Living room', [2, 2, 1], [[0, 0, .1, 2, 2, .1, DK], [0, 0, .1, .08, 2, .6, W], [1.92, 0, .1, .08, 2, .6, W], ...[0, .5, 1, 1.5, 1.94].map(y => [0, y, .1, 2, .06, .6, W]), [.12, .06, .25, .5, .36, .35, '#c94b4b'], [.66, .06, .25, .6, .3, .35, '#3b7a57'], [.12, .56, .25, .8, .33, .35, '#4a77b8'], [1.1, .56, .25, .6, .38, .35, '#e8b93f'], [.2, 1.06, .25, .6, .36, .35, '#9b6be0'], [1, 1.06, .25, .8, .3, .35, '#e07a6a'], [.3, 1.56, .25, 1.1, .3, .35, '#4fa7a0']], { price: 60 }),
  O('chair', 'Chair', 'Dining', [1, 1, 1], [[.15, .42, .15, .7, .08, .7, W], [.15, .5, .15, .7, .62, .08, W], ...[[.17, .17], [.75, .17], [.17, .75], [.75, .75]].map(([x, z]) => [x, 0, z, .08, .42, .08, DK])], { use: 'sit', label: 'Sit', price: 15 }),
  O('dining_table', 'Dining table', 'Dining', [2, 1, 2], [[0, .72, 0, 2, .1, 2, W], ...legs(2, .72, 2, DK), [.8, .82, .8, .4, .16, .4, '#e8433f']], { price: 50 }),
  O('counter', 'Kitchen counter', 'Kitchen', [1, 1, 1], [[0, 0, .05, 1, .88, .9, WH], [0, .88, 0, 1, .1, 1, '#59606c'], [.1, .5, .94, .8, .05, .04, ST]], { price: 30 }),
  O('stove', 'Cooker', 'Kitchen', [1, 1, 1], [[0, 0, .05, 1, .9, .9, ST], [0, .9, .05, 1, .06, .9, BK], [.12, .96, .14, .3, .02, .3, '#d9443f', 1], [.58, .96, .14, .3, .02, .3, '#d9443f', 1], [.35, .96, .56, .3, .02, .3, '#d9443f', 1], [.12, .15, .94, .76, .5, .03, BK]], { use: 'cook', label: 'Cook', price: 90 }),
  O('sink', 'Kitchen sink', 'Kitchen', [1, 1, 1], [[0, 0, .05, 1, .88, .9, WH], [0, .88, 0, 1, .1, 1, '#59606c'], [.2, .97, .25, .6, .02, .5, ST], [.46, .97, .08, .08, .4, .08, ST], [.46, 1.32, .08, .08, .06, .32, ST]], { price: 35 }),
  O('fridge', 'Refrigerator', 'Kitchen', [1, 2, 1], [[0, 0, .05, 1, 1.95, .85, '#e6ebf0'], [.03, .03, .9, .94, 1.12, .06, WH], [.03, 1.2, .9, .94, .72, .06, WH], [.82, .5, .96, .05, .5, .04, ST], [.82, 1.3, .96, .05, .4, .04, ST]], { use: 'fridge', label: 'Take a snack', price: 100 }),
  O('shower', 'Shower', 'Bathroom', [1, 2, 1], [[0, 0, 0, 1, .1, 1, WH], [0, .1, 0, .04, 1.9, 1, '#bfe4f2'], [.96, .1, 0, .04, 1.9, 1, '#bfe4f2'], [.46, .5, .02, .08, 1.4, .06, ST], [.36, 1.8, .06, .28, .05, .3, ST]], { use: 'shower', label: 'Shower', price: 70 }),
  O('toilet', 'Toilet', 'Bathroom', [1, 1, 1], [[.25, 0, .3, .5, .42, .6, WH], [.2, .42, .28, .6, .07, .65, '#ffffff'], [.2, .3, .05, .6, .7, .24, WH]], { price: 30 }),
  O('bath', 'Bathtub', 'Bathroom', [2, 1, 1], [[0, 0, .02, 2, .6, .1, WH], [0, 0, .88, 2, .6, .1, WH], [0, 0, .02, .1, .6, .96, WH], [1.9, 0, .02, .1, .6, .96, WH], [.05, 0, .05, 1.9, .42, .9, '#8fd4ee'], [.12, .6, .45, .08, .3, .1, ST]], { use: 'shower', label: 'Take a bath', price: 90 }),
  O('floor_lamp', 'Floor lamp', 'Lighting', [1, 2, 1], [[.3, 0, .3, .4, .06, .4, BK], [.47, .06, .47, .06, 1.3, .06, BK], [.25, 1.35, .25, .5, .42, .5, '#ffe6a3', 1]], { use: 'toggle', label: 'Switch', light: '#ffd58a', price: 25 }),
  O('ceiling_lamp', 'Pendant lamp', 'Lighting', [1, 1, 1], [[.47, .5, .47, .06, .5, .06, BK], [.2, .25, .2, .6, .26, .6, '#ffe6a3', 1]], { solid: false, use: 'toggle', label: 'Switch', light: '#ffe0a8', price: 25 }),
  O('street_lamp', 'Street lamp', 'Outdoor', [1, 5, 1], [[.35, 0, .35, .3, .3, .3, BK], [.44, .3, .44, .12, 4.1, .12, BK], [.3, 4.35, .3, .4, .5, .4, '#ffe6a3', 1], [.24, 4.85, .24, .52, .1, .52, BK]], { light: '#ffd58a', slim: true, price: 40 }),
  O('plant', 'Potted plant', 'Decor', [1, 1, 1], [[.3, 0, .3, .4, .35, .4, '#c9704a'], [.2, .35, .2, .6, .3, .6, GR], [.32, .6, .32, .36, .35, .36, '#6cc05e']], { slim: true, price: 12 }),
  O('palm', 'Indoor palm', 'Decor', [1, 2, 1], [[.28, 0, .28, .44, .4, .44, WH], [.45, .4, .45, .1, .8, .1, DK], [.05, 1.2, .35, .9, .14, .3, GR], [.35, 1.2, .05, .3, .14, .9, GR], [.25, 1.34, .25, .5, .4, .5, '#6cc05e']], { slim: true, price: 25 }),
  O('painting', 'Painting', 'Decor', [2, 1, 1], [[.1, .05, 0, 1.8, .9, .08, '#e8b93f'], [.18, .12, .08, 1.64, .76, .02, '#86c8f0'], [.18, .12, .1, 1.64, .28, .01, GR], [1.2, .6, .1, .24, .2, .01, '#ffd23f']], { solid: false, price: 40 }),
  O('curtains', 'Curtains', 'Decor', [2, 2, 1], [[0, 1.9, 0, 2, .08, .12, DK], [.02, .1, .02, .5, 1.8, .1, '#e07a6a'], [1.48, .1, .02, .5, 1.8, .1, '#e07a6a']], { solid: false, price: 20 }),
  O('desk', 'Computer desk', 'Study', [2, 2, 1], [[0, .72, .05, 2, .08, .9, W], ...legs(2, .72, 1, DK), [.6, 1, .25, .8, .5, .06, BK], [.64, 1.04, .31, .72, .42, .01, '#4deaff', 1], [.92, .8, .25, .16, .2, .06, BK], [.7, .8, .55, .6, .03, .22, BK]], { use: 'jobs', label: 'Browse jobs', price: 85 }),
  O('school_desk', 'School desk', 'Study', [1, 1, 1], [[.05, .62, .1, .9, .07, .6, W], [.1, 0, .15, .07, .62, .07, BK], [.83, 0, .15, .07, .62, .07, BK], [.1, 0, .6, .07, .62, .07, BK], [.83, 0, .6, .07, .62, .07, BK], [.3, .69, .25, .4, .03, .28, WH]], { use: 'sit', label: 'Sit', price: 18 }),
  O('cabinet', 'Storage cabinet', 'Study', [1, 1, 1], [[0, 0, .08, 1, .95, .84, W], [.06, .08, .9, .88, .36, .05, '#dba871'], [.06, .52, .9, .88, .36, .05, '#dba871'], [.42, .24, .94, .16, .05, .04, BK], [.42, .68, .94, .16, .05, .04, BK]], { price: 25 }),
  O('easel', 'Painter’s easel', 'Study', [1, 2, 1], [[.15, 0, .4, .07, 1.7, .07, W], [.78, 0, .4, .07, 1.7, .07, W], [.1, .6, .46, .8, .06, .14, W], [.12, .68, .48, .76, .85, .05, WH], [.25, .8, .53, .3, .3, .01, '#e8433f'], [.5, 1.05, .53, .3, .3, .01, '#4a77b8']], { slim: true, price: 35 }),
  O('perfume_station', 'Perfume lab', 'Crafting', [2, 2, 1], [[0, 0, .05, 2, .85, .9, '#b9a3ea'], [0, .85, 0, 2, .08, 1, WH], [.15, .93, .3, .22, .4, .22, '#f5a9c4'], [.5, .93, .3, .22, .55, .22, '#93dcb8'], [.85, .93, .3, .22, .35, .22, '#f9d85e'], [1.3, .93, .2, .5, .12, .5, BK], [1.48, 1.05, .38, .14, .6, .14, '#bfe4f2']], { use: 'perfume', label: 'Create a perfume', price: 150 }),
  O('shop_counter', 'Shop counter', 'Business', [2, 1, 1], [[0, 0, .1, 2, .95, .8, '#3f8f8a'], [0, .95, .05, 2, .08, .9, WH], [1.3, 1.03, .3, .45, .3, .35, BK], [.1, .3, .9, 1.8, .2, .03, '#f9d85e']], { use: 'shop', label: 'Shop', price: 70 }),
  O('shelf', 'Display shelf', 'Business', [2, 2, 1], [[0, 0, .1, 2, 1.9, .1, WH], ...[0, .6, 1.2].map(y => [0, y, .1, 2, .07, .7, ST]), [.1, .07, .25, .4, .35, .4, '#e8433f'], [.6, .07, .25, .5, .3, .4, '#f9d85e'], [1.2, .07, .25, .6, .4, .4, '#4fa544'], [.1, .67, .25, .7, .3, .4, '#4a77b8'], [1, .67, .25, .8, .36, .4, '#f5a9c4'], [.2, 1.27, .25, .6, .3, .4, '#e2a63e'], [1.1, 1.27, .25, .6, .3, .4, '#93dcb8']], { price: 50 }),
  O('hospital_bed', 'Hospital bed', 'Business', [1, 1, 2], [[0, .4, 0, 1, .1, 2, ST], [.05, .5, .05, .9, .16, 1.9, WH], [.04, .52, .7, .92, .17, 1.26, '#8fd4ee'], [.2, .66, .12, .6, .1, .34, '#ffffff'], ...legs(1, .4, 2, ST), [0, .4, 0, 1, .6, .06, ST]], { price: 70 }),
  O('crate', 'Crate', 'Business', [1, 1, 1], [[.02, 0, .02, .96, .94, .96, W], [0, 0, 0, 1, .1, 1, DK], [0, .86, 0, 1, .1, 1, DK]], { price: 10 }),
  O('bench', 'Park bench', 'Outdoor', [2, 1, 1], [[0, .42, .25, 2, .08, .55, W], [0, .6, .2, 2, .35, .07, W], [.15, 0, .3, .1, .42, .4, BK], [1.75, 0, .3, .1, .42, .4, BK]], { use: 'sit', label: 'Sit', price: 25 }),
  O('fence', 'Picket fence', 'Outdoor', [1, 1, 1], [[0, .3, .45, 1, .1, .06, WH], [0, .65, .45, 1, .1, .06, WH], [.12, 0, .42, .16, .95, .12, WH], [.42, 0, .42, .16, .95, .12, WH], [.72, 0, .42, .16, .95, .12, WH]], { thin: true, price: 5 }),
  O('mailbox', 'Mailbox', 'Outdoor', [1, 1, 1], [[.45, 0, .45, .1, .75, .1, DK], [.3, .7, .2, .4, .3, .6, '#d9443f'], [.7, .85, .3, .03, .2, .08, '#f9d85e']], { slim: true, price: 12 }),
  O('market_stall', 'Market stall', 'Outdoor', [3, 3, 2], [[0, 0, .3, 3, .85, 1.2, W], ...[[.05, .1], [2.85, .1], [.05, 1.8], [2.85, 1.8]].map(([x, z]) => [x, 0, z, .1, 2.5, .1, DK]), ...[0, 1, 2, 3, 4, 5].map(i => [i * .5, 2.5, 0, .5, .14, 2, i % 2 ? WH : '#e8433f']), [.2, .85, .5, .7, .2, .8, '#e8a83c'], [1.1, .85, .5, .7, .2, .8, '#4fa544'], [2, .85, .5, .8, .2, .8, '#d9443f']], { use: 'shop', label: 'Shop', price: 120 }),
  O('lift', 'Lift', 'Doors', [2, 3, 1], [[0, 0, 0, 2, 2.6, .2, '#59606c'], [.1, 0, .2, .88, 2.4, .06, ST], [1.02, 0, .2, .88, 2.4, .06, ST], [.7, 2.46, .2, .6, .14, .06, '#4deaff', 1]], { use: 'lift', label: 'Take the lift', solid: false, price: 200 }),
];
export const OBJECTS = Object.fromEntries(OBJECT_DEFS.map(d => [d.key, d]));

/** Footprint in cells after rotation. */
export const footprint = (type, rot) => { const [x, y, z] = OBJECTS[type].size; return rot & 1 ? [z, y, x] : [x, y, z]; };

/** Collision box of a placed object, or null when it does not block movement. */
export function objectBox(o) {
  const d = OBJECTS[o.type];
  if (!d.solid || (d.thin && d.use === 'toggle' && o.on)) return null;
  const [fx, , fz] = footprint(o.type, o.rot);
  let h = 0;
  for (const p of d.parts) h = Math.max(h, p[1] + p[4]);
  const b = [o.x, o.y, o.z, o.x + fx, o.y + h, o.z + fz];
  if (d.thin) { if (o.rot & 1) { b[0] += .4; b[3] -= .4; } else { b[2] += .4; b[5] -= .4; } }
  if (d.slim) { b[0] += .3; b[3] -= .3; b[2] += .3; b[5] -= .3; }
  return b;
}
