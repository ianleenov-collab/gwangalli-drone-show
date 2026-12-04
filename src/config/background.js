// Tunable constants for the night-beach background (src/scene/world.js).
// Meters; colors are hex strings. Everything here must stay dimmer than the drones.
export const background = {
  crowd: {
    count: 750,
    share: { front: 0.68, side: 0.16, behind: 0.16 }, // where people stand relative to the camera
    front: { zMin: 200, zMax: 250, xHalf: 80 },
    side: { xMin: 62, xMax: 150, zMin: 198, zMax: 300 },
    behind: { zMin: 268, zMax: 335, xHalf: 90 },
    cameraClear: 5,          // no one closer than this to the camera (x 0, z 260)
    minGap: 0.62,            // minimum spacing between people
    camera: { x: 0, z: 260 },
    headMin: 1.55, headMax: 1.85,
    phoneShare: 0.08, phoneY: [1.4, 1.6], phoneSize: [0.07, 0.15],
    phoneColors: ['#9CC2FF', '#DDE8FF', '#FFD9A8', '#B8F0E8'],
    phoneLevel: 0.62,        // phone screen brightness (drones are 1.0)
    glowBrightness: 0.55,
    body: '#010204', rim: '#3A4F78', warm: '#FFC983',
    rimPower: 3.0, rimStrength: 0.1, streetLight: 0.0,
  },
  sand: {
    waterDark: 0.55,         // multiplier at the waterline (darker toward the water)
    waterFadeZ: [40, 210],
    promenadeFrom: 230, promenadeTo: 345, promenadeGlow: 0.14,
    promenadeColor: '#FFC983',
    wetBand: 18,             // darker, bluish wet sand near the shore
    noise: 0.22,             // brightness variation amount
    streetPoolSpacing: 12,
  },
  bridge: {
    cableStep: 6, deckStep: 8, towerStep: 9,
    deckHeight: 12, deckUpperY: 5.5, deckLowerY: -3.5, deckEdgeZ: 9.4,
    cableBright: [0.55, 0.85], deckBright: [0.6, 0.95], lowerDeckDim: 0.8, towerBright: [0.7, 1.05],
    warmShare: 0.55,         // share of warm-white lights among cool/warm
    gain: 0.66,
  },
  city: {
    windowsPerBlock: 14,
    occupancy: [0.08, 0.75], // lit share per block, random per block
    accentShare: 0.06,       // colored windows
    accents: ['#FF6A4D', '#5FE0B0', '#6FA8FF', '#FF8AD0', '#FFB347'],
    warmTints: ['#FFD9A8', '#FFC983', '#FFE2B8'],
    coolTints: ['#DDE8FF', '#BFD4FF'],
    beacon: '#FF4D40', beaconMinH: 70, beaconShare: 0.5,
    gain: 0.24,
  },
  glints: {
    shoreCount: 170, shoreZ: [3, 38], shoreXHalf: 380,
    bridgeCount: 300, bridgeZ: [-1300, -10], bridgeXHalf: 880,
    bridgeLightZ: -1500,     // where the bridge lights sit; used to line glints up under them
    brightMin: 0.08, brightMax: 0.34,
    sizeMul: [0.9, 1.5],
    speed: [0.6, 1.8],
    shoreColors: ['#FFD9A8', '#DDE8FF', '#FFC983'],
    bridgeColors: ['#FFE2B8', '#DDE8FF', '#FFD9A8'],
  },
};
