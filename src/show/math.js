export const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const easeInOut = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
// Sine-out keeps the burst immediate while limiting the 1 ms boundary displacement.
export const easeOut = (x) => Math.sin(clamp01(x) * Math.PI / 2);
export const eases = { easeInOut, easeOut, linear: clamp01 };
export function hash01(index, cue, slot = 0) {
  let cueSeed = cue;
  if (typeof cue === 'string') {
    cueSeed = 0;
    for (let i = 0; i < cue.length; i++) cueSeed = Math.imul(cueSeed, 31) + cue.charCodeAt(i) | 0;
  }
  let h = Math.imul(index + 1, 0x27d4eb2d) ^ Math.imul(cueSeed + 31, 0x85ebca6b) ^ Math.imul(slot + 17, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
