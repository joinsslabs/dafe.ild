import { meshColumn } from './mesher.js';
onmessage = ({ data: { id, pad, h } }) => {
  const r = meshColumn(pad, h);
  postMessage({ id, r }, r.filter(Boolean).flatMap(m => [m.p.buffer, m.d.buffer, m.i.buffer]));
};
