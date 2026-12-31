// Run-length encoding for chunk payloads: [count u16, id u16]*. Typical city chunk: 8 KB -> a few hundred bytes.
export function encodeChunk(a) {
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i + 1;
    while (j < a.length && a[j] === a[i]) j++;
    out.push(j - i, a[i]);
    i = j;
  }
  const u = new Uint16Array(out);
  return new Uint8Array(u.buffer);
}
export function decodeChunk(bytes, len = 4096) {
  if (bytes.length % 4) throw new Error('corrupt chunk payload');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const a = new Uint16Array(len);
  let p = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const n = dv.getUint16(i, true);
    a.fill(dv.getUint16(i + 2, true), p, p + n);
    p += n;
  }
  if (p !== len) throw new Error('corrupt chunk payload');
  return a;
}
export function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}
export function fromB64(b) {
  const s = atob(b), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
