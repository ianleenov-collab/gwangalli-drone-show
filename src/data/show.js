import data from './show.json' with { type: 'json' };
export const poses = Object.fromEntries(Object.entries(data.poses).map(([id, p]) => [id, Float32Array.from(p)]));
export const meta = data.meta;

