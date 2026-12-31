// Block catalogue. IDs are stable forever: append, never renumber.
// tex: one spec, or [top, side, bottom]. Spec = 'painter:#colour[:#colour2]' (painted by client/render/textures.js)
const D = (id, key, name, cat, tex, o = {}) => ({ id, key, name, cat, tex: Array.isArray(tex) ? tex : [tex, tex, tex], solid: true, pass: 'opaque', price: 1, ...o });

export const BLOCK_DEFS = [
  D(1, 'grass', 'Grass', 'Nature', ['grass:#7cc455', 'grass_side:#7cc455:#9a6a44', 'speck:#9a6a44']),
  D(2, 'dirt', 'Dirt', 'Nature', 'speck:#9a6a44'),
  D(3, 'stone', 'Stone', 'Nature', 'speck:#8f96a0'),
  D(4, 'sand', 'Sand', 'Nature', 'speck:#f0dca0'),
  D(5, 'water', 'Water', 'Nature', 'water:#3fa9e0', { solid: false, pass: 'water', liquid: true }),
  D(6, 'asphalt', 'Asphalt', 'City', 'speck:#4a4f5a'),
  D(7, 'road_line', 'Road marking', 'City', ['line:#4a4f5a:#f5e9b8', 'speck:#4a4f5a', 'speck:#4a4f5a']),
  D(8, 'pavement', 'Pavement', 'City', 'slab:#c9ccd2'),
  D(9, 'crosswalk', 'Crosswalk', 'City', ['flat:#eef0f2', 'speck:#4a4f5a', 'speck:#4a4f5a']),
  D(10, 'white', 'White plaster', 'Walls', 'plaster:#f6f4ee'),
  D(11, 'cream', 'Cream plaster', 'Walls', 'plaster:#f3dfb8'),
  D(12, 'coral', 'Coral plaster', 'Walls', 'plaster:#f08a72'),
  D(13, 'pink', 'Pink plaster', 'Walls', 'plaster:#f5a9c4'),
  D(14, 'sky', 'Sky plaster', 'Walls', 'plaster:#86c8f0'),
  D(15, 'mint', 'Mint plaster', 'Walls', 'plaster:#93dcb8'),
  D(16, 'lemon', 'Lemon plaster', 'Walls', 'plaster:#f9d85e'),
  D(17, 'lilac', 'Lilac plaster', 'Walls', 'plaster:#b9a3ea'),
  D(18, 'red', 'Red plaster', 'Walls', 'plaster:#d9443f'),
  D(19, 'navy', 'Navy plaster', 'Walls', 'plaster:#2f4672'),
  D(20, 'forest', 'Forest plaster', 'Walls', 'plaster:#3b7a57'),
  D(21, 'charcoal', 'Charcoal plaster', 'Walls', 'plaster:#3b3f4a'),
  D(22, 'grey', 'Concrete', 'Walls', 'plaster:#a9aeb8'),
  D(23, 'brick_red', 'Red brick', 'Walls', 'brick:#b5533c:#e2cdb8'),
  D(24, 'brick_sand', 'Sand brick', 'Walls', 'brick:#d8b27a:#f2e4c8'),
  D(25, 'brick_grey', 'Grey brick', 'Walls', 'brick:#7d8490:#c4c9d0'),
  D(26, 'brick_white', 'White brick', 'Walls', 'brick:#efece6:#cfcac0'),
  D(27, 'planks', 'Oak planks', 'Wood', 'planks:#c8935a'),
  D(28, 'planks_dark', 'Walnut planks', 'Wood', 'planks:#7a4f33'),
  D(29, 'planks_white', 'White planks', 'Wood', 'planks:#efe8dc'),
  D(30, 'log', 'Log', 'Wood', ['rings:#c8a06a:#7a5233', 'bark:#7a5233', 'rings:#c8a06a:#7a5233']),
  D(31, 'leaves', 'Leaves', 'Nature', 'leaves:#4fa544'),
  D(32, 'leaves_pink', 'Blossom', 'Nature', 'leaves:#f4a3c0'),
  D(33, 'leaves_gold', 'Golden leaves', 'Nature', 'leaves:#e8a83c'),
  D(34, 'hedge', 'Hedge', 'Nature', 'leaves:#3b8a48'),
  D(35, 'glass', 'Clear glass', 'Glass', 'glass:#d8f0fa', { pass: 'glass' }),
  D(36, 'window', 'Tower window', 'Glass', 'window:#5b9fd0', { nightGlow: true, price: 2 }),
  D(37, 'window_dark', 'Dark window', 'Glass', 'window:#3a5674', { nightGlow: true, price: 2 }),
  D(38, 'glass_tint', 'Tinted glass', 'Glass', 'glass:#6fb7e8', { pass: 'glass' }),
  D(39, 'marble', 'Marble', 'Floors', 'marble:#f4f2f0'),
  D(40, 'tile', 'White tile', 'Floors', 'tiles:#eef1f3:#c5ccd3'),
  D(41, 'tile_check', 'Checker tile', 'Floors', 'check:#f1f1ee:#3b3f4a'),
  D(42, 'wood_floor', 'Parquet', 'Floors', 'parquet:#d9a86a'),
  D(43, 'carpet_red', 'Red carpet', 'Floors', 'cloth:#b8323a'),
  D(44, 'carpet_blue', 'Blue carpet', 'Floors', 'cloth:#4a77b8'),
  D(45, 'carpet_cream', 'Cream carpet', 'Floors', 'cloth:#efe3cc'),
  D(46, 'roof_red', 'Terracotta roof', 'Roofs', 'shingle:#c4573a'),
  D(47, 'roof_slate', 'Slate roof', 'Roofs', 'shingle:#525c6e'),
  D(48, 'roof_blue', 'Blue roof', 'Roofs', 'shingle:#3f6fae'),
  D(49, 'roof_green', 'Green roof', 'Roofs', 'shingle:#4c8a63'),
  D(50, 'steel', 'Steel', 'Modern', 'metal:#b6bfca', { price: 2 }),
  D(51, 'gold', 'Gold trim', 'Modern', 'metal:#e8b93f', { price: 8 }),
  D(52, 'lamp', 'Lamp block', 'Modern', 'lamp:#ffe6a3', { glow: true, price: 3 }),
  D(53, 'neon_pink', 'Pink neon', 'Modern', 'lamp:#ff5ca8', { glow: true, price: 4 }),
  D(54, 'neon_cyan', 'Cyan neon', 'Modern', 'lamp:#4deaff', { glow: true, price: 4 }),
  D(55, 'cobble', 'Cobblestone', 'Floors', 'cobble:#8b909a'),
  D(56, 'gravel', 'Gravel', 'Nature', 'cobble:#b3aca0'),
  D(57, 'farmland', 'Farmland', 'Nature', ['furrow:#6e4a30', 'speck:#6e4a30', 'speck:#6e4a30']),
  D(58, 'wheat', 'Wheat', 'Plants', 'crop:#e6c14d', { solid: false, pass: 'cut', shape: 'cross' }),
  D(59, 'tall_grass', 'Tall grass', 'Plants', 'blades:#69b548', { solid: false, pass: 'cut', shape: 'cross' }),
  D(60, 'flower_red', 'Poppies', 'Plants', 'flower:#e8433f', { solid: false, pass: 'cut', shape: 'cross' }),
  D(61, 'flower_yellow', 'Daisies', 'Plants', 'flower:#ffd23f', { solid: false, pass: 'cut', shape: 'cross' }),
  D(62, 'flower_purple', 'Lavender', 'Plants', 'flower:#9b6be0', { solid: false, pass: 'cut', shape: 'cross' }),
  D(63, 'snow', 'Snow', 'Nature', 'speck:#f7fafc'),
  D(64, 'terracotta', 'Terracotta', 'Walls', 'plaster:#c9704a'),
];

export const AIR = 0;
export const BLOCKS = [];           // by id
export const B = {};                // key -> id
for (const d of BLOCK_DEFS) { BLOCKS[d.id] = d; B[d.key] = d.id; }

export const SOLID = new Uint8Array(1024);
export const OPAQUE = new Uint8Array(1024);
for (const d of BLOCK_DEFS) { SOLID[d.id] = d.solid ? 1 : 0; OPAQUE[d.id] = d.pass === 'opaque' ? 1 : 0; }
export const isBlock = (id) => id === 0 || !!BLOCKS[id];

/** Unique texture specs -> array-texture layers; LAYERS[id*3 + (0 top,1 side,2 bottom)] */
export const TEXTURES = [];
export const LAYERS = new Uint8Array(1024 * 3);
for (const d of BLOCK_DEFS) d.tex.forEach((t, i) => {
  let n = TEXTURES.indexOf(t);
  if (n < 0) n = TEXTURES.push(t) - 1;
  LAYERS[d.id * 3 + i] = n;
});
