// Deep-sea formation data. Drone i here is drone i of src/data/show.json (shared P_GROUND -> P_AIR takeoff).
// Throws if deepsea.json was built from a different P_AIR (rebuild: npm run formations:deepsea).
import raw from '../../data/deepsea.json' with { type: 'json' };
import showRaw from '../../data/show.json' with { type: 'json' };

export const FORMAT = 'deepsea-formations/2';
// Same formula as scripts/build-deepsea.mjs (airChecksumMethod in the json).
export function airChecksum(flat) {
  let sum = 0;
  for (let k = 0; k < flat.length; k++) sum += Math.round(flat[k] * 1000) * ((k % 997) + 1);
  return sum;
}
export function loadDeepsea(data = raw, showData = showRaw) {
  if (data.format !== FORMAT) throw new Error(`deepsea.json format ${data.format}, expected ${FORMAT}: run npm run formations:deepsea`);
  const air = showData.poses.P_AIR, ground = showData.poses.P_GROUND;
  if (!air || air.length !== 3 * data.count || !ground) throw new Error('show.json P_AIR/P_GROUND missing or wrong size');
  const sum = airChecksum(air);
  if (sum !== data.airChecksum) throw new Error(`deepsea.json is stale: airChecksum ${data.airChecksum} != show.json P_AIR ${sum}. Run npm run formations:deepsea`);
  const poses = { P_GROUND: Float32Array.from(ground), P_AIR: Float32Array.from(air) };
  for (const [id, flat] of Object.entries(data.poses)) poses[id] = Float32Array.from(flat);
  // *_END poses (motion end states baked by the builder) share the drone metadata of their base pose.
  const meta = {};
  for (const [id, m] of Object.entries(data.meta)) meta[id] = m.endOf ? { ...data.meta[m.endOf], ...m } : m;
  return Object.freeze({ count: data.count, order: data.order, poses: Object.freeze(poses), meta: Object.freeze(meta), transitions: data.transitions, airChecksum: sum });
}
export const deepsea = loadDeepsea();
