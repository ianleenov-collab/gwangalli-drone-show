// Display-only white balance. The evaluator's RGB arrays are always left intact.
// Default white family; a program may pass its own targets.
const whites = [[255, 233, 184], [255, 255, 255], [255, 241, 214]];
export const clampTemperature = value => Math.max(2700, Math.min(6500, Number(value) || 4000));
export function isWhiteFamily(r, g, b, family = whites) {
  return family.some(c => Math.abs(r - c[0] / 255) < 1e-6 && Math.abs(g - c[1] / 255) < 1e-6 && Math.abs(b - c[2] / 255) < 1e-6);
}
export function displayedColor(r, g, b, kelvin = 4000, family = whites) {
  if (!isWhiteFamily(r, g, b, family)) return [r, g, b];
  const k = clampTemperature(kelvin);
  const t = k < 4000 ? (4000 - k) / 1300 : (k - 4000) / 2500;
  const tint = k < 4000 ? [1, .72, .42] : [.75, .86, 1];
  return [r * (1 + (tint[0] - 1) * t), g * (1 + (tint[1] - 1) * t), b * (1 + (tint[2] - 1) * t)];
}
export function displayedHex(frame, index, kelvin = 4000) {
  if (frame.brightness[index] <= 0) return 'OFF';
  const j = index * 3, c = displayedColor(frame.colors[j], frame.colors[j + 1], frame.colors[j + 2], kelvin);
  return '#' + c.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
