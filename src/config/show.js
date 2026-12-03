// Coordinates in meters: x audience-right, y up, z toward the audience.
export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
export const show = {
  counts: { drones: 1000, wakeOriginIndex: 416 },
  durationSec: 60,
  ground: { cols: 40, rows: 25, spacing: 1.5, z0: 70, y: .5 },
  air: { cols: 40, rows: 25, spacing: 4, yMin: 45 },
  text: { width: 200, height: 70, centerY: 95, digitWidth: 40, gap: 40 / 3 },
  wireframe2026: {
    digitWidth: 44, digitHeight: 70, stroke: 12, gap: 12, depth: 36, yawDeg: 28,
    frontSpacing: 4, backSpacing: 5, depthInterior: 5,
    parts: {
      front: { color: 'tealFront', brightness: 1, size: 1 },
      depth: { color: 'tealDepth', brightness: .55, size: .85 },
      back: { color: 'tealBack', brightness: .3, size: .75 },
    },
  },
  wireframe2027: {
    parts: {
      front: { color: 'sunTop', brightness: 1, size: 1 },
      depth: { color: 'tealDepth', brightness: .55, size: .85 },
      back: { color: 'tealFront', brightness: .4, size: .75 },
      park: { color: 'tealBack', brightness: 0, size: 1 },
    },
  },
  hourglass: {
    parts: {
      glass: { color: 'tealDepth', brightness: .75, size: .9 },
      frame: { color: 'sunMiddle', brightness: .9, size: 1 },
      sandTop: { color: 'burstGold', brightness: 1, size: .9 },
      sandBottom: { color: 'burstGold', brightness: 1, size: .9 },
      stream: { color: 'burstGold', brightness: 1, size: .7 },
      spare: { color: 'tealBack', brightness: 0, size: 1 },
    },
    drainSec: 4.8, softEdgeSec: .15,
    // Side-panel countdown digits (drones without a pose part): larger beads so neighbours (2.5 m apart) overlap into bars.
    digitSize: 1.8,
  },
  spin: {
    center: [[12,0],[17,0],[21,-56],[29,-216],[32,-360]],
    final: [[42,0],[44.5,-63],[47.5,7],[50,0]],
  },
  moveCheckSteps: 40,
  audience: { x: 0, eye: 4, z: 260 },
  formationCenter: [0, 95, 0],
  palette: {
    wake: '#FFE9B8', tealFront: '#3EE6D6', tealDepth: '#8FEFE6', tealBack: '#1C8C9A', white: '#FFFFFF',
    burstGold: '#FFD36A', burstPink: '#FF4FA3', burstSide: '#7FF5FF',
    sunBottom: '#FF5A1F', sunMiddle: '#FFB347', sunTop: '#FFF1D6',
    warm: '#FFD9A8', cool: '#DDE8FF', bridge: '#FFE2B8', street: '#FFC983',
    skyTop: '#070B14', skyHorizon: '#16203A', sea: '#070C15', seaFar: '#0B1424',
    sand: '#0A0D14', city: '#0B0F18', beachBlock: '#0B0F18',
    bridgeBody: '#05070C', bridgeCable: '#0D1420', bridgeBeacon: '#FF4D40',
  },
  camera: {
    fov: 75, near: 0.1, far: 6000, defaultPitchDeg: -8,
    lookPitchMinDeg: -60, lookPitchMaxDeg: 30, dragSensitivity: 0.4 * Math.PI / 180,
    formationYawDeg: -15, formationPitchDeg: 14, orbitPitchMinDeg: -60, orbitPitchMaxDeg: 85, seaClearance: 3,
    beachPitchMinDeg: -80, beachPitchMaxDeg: 85, beachFovMin: 15, beachFovMax: 90,
  },
  orbit: { yawDeg: 60, pitchMinDeg: -10, pitchMaxDeg: 25 },
  points: {
    droneWorldSize: 2, minPx: 4, maxPx: 24, nearFadeStart: 2, nearFadeEnd: 6,
    depthCue: { range: 60, nearGain: 1.15, farGain: .25, nearSize: 1.2, farSize: .7 },
    beadSpacingRatio: .55, beadMinPx: .5,
    pixelRatioCap: { touch: 1.5, desktop: 2 },
    mirrorBrightness: 0.12, mirrorStretch: 0.3, mirrorSizeMul: 3.5, mirrorMaxZ: 38,
  },
  world: {
    fogDensity: 0.00016, skyRadius: 4500, shoreZ: 40,
    bridge: { z: -1500, halfSpan: 900, towerX: 350, towerH: 220, deckY: 35, anchorY: 30, midY: 60 },
    city: { count: 150, zMin: -2600, zMax: -1700, xMin: 700, xMax: 3000, windowsPerBlock: 9 },
    beachfront: {
      count: 300, xMax: 900, zMin: 350, zMax: 700, windowsPerBlock: 16,
      hMin: 25, hMax: 150, wMin: 18, wMax: 46, dMin: 16, dMax: 30,
      streets: [{ z: 330, step: 11 }, { z: 410, step: 14 }],
    },
    seed: 20271204,
  },
};


// Shared pose-specific light and sprite specifications.
export const poseParts = { P_2026: show.wireframe2026.parts, P_HOURGLASS: show.hourglass.parts, P_2027: show.wireframe2027.parts };
