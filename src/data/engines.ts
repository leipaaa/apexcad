import type { CamCard, EnginePreset, TimingDrive, ValvetrainType } from '../types/engine.ts';

const inline = (n: number) => ({ bankOf: Array(n).fill(0), rowOf: Array.from({ length: n }, (_, i) => i) });

/** V/flat engine where cylinders 1..n/2 sit on bank A and the rest on bank B (Ford/Ferrari/Lamborghini style). */
const splitBanks = (n: number, a: number, b: number, bOffset: number) => {
  const h = n / 2;
  return {
    bankOf: Array.from({ length: n }, (_, i) => (i < h ? a : b)),
    rowOf: Array.from({ length: n }, (_, i) => (i < h ? i : i - h + bOffset)),
  };
};

/** V/flat engine where odd cylinders sit on bank A, even on bank B (GM/Nissan/Subaru style). */
const alternatingBanks = (n: number, a: number, b: number, bOffset: number) => ({
  bankOf: Array.from({ length: n }, (_, i) => (i % 2 === 0 ? a : b)),
  rowOf: Array.from({ length: n }, (_, i) => Math.floor(i / 2) + (i % 2 ? bOffset : 0)),
});

/** W16: two 15° VR8 blocks at ±45°; inside each VR8 the pistons zig-zag between ±7.5° sub-rows. */
const w16 = () => {
  const bankOf: number[] = [], rowOf: number[] = [];
  for (const side of [-1, 1]) for (let k = 0; k < 8; k++) {
    bankOf.push(side * 45 + (k % 2 ? 7.5 : -7.5) * side);
    rowOf.push(k * 0.5 + (side > 0 ? 0.12 : 0));
  }
  return { bankOf, rowOf };
};

const BASE: EnginePreset[] = [
  {
    id: 'gcv160', fuelSystem: 'carb', torqueShape: [[1700, 0.9]], sound: { pipeMs: [1.1, 1.1], muffler: 1500, rasp: 0.9, body: 320, lump: 0.25, formants: [520, 1700], sharp: 0.5, drive: 0.6, intake: 0.1, skew: 0, whistle: 0, crackle: 0, lope: 0.35, level: 1.5 }, look: { block: '#8f908c', cover: '#a9aba7', finish: 'satin', plenum: '#1b1b1b', coils: 'none', spark: 'coil', finned: true, race: true }, name: 'Honda GCV160', car: 'Lawn mower (vertical-shaft)', layout: 'I', configLabel: '1-cyl 4-stroke, air-cooled',
    cylinders: 1, displacementCc: 160, boreMm: 64, strokeMm: 50, rodMm: 85, compression: 8.5,
    valvetrain: 'OHC', valvesPerCyl: 2, valvetrainLabel: 'OHC, 2v (belt-driven)',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1], ...inline(1), numberingNote: 'Single cylinder: one power stroke every 720°.',
    peakHp: 4.4, peakHpRpm: 3600, peakNm: 9.4, peakNmRpm: [2500, 2500], redline: 3600, idle: 1700, verticalShaft: true,
  },
  {
    // Yamaha YZ250 (2019–): 249 cc, 66.4 × 72 mm, reed-valve 2-stroke, Keihin PWK38S, YPVS power valve (8.9–10.6:1).
    // Yamaha publishes no crank power; 46.1 hp is MXA's 2019 dyno figure. Gearbox 27/14 23/15 23/18 24/22 20/21, primary 63/21, final 50/14 (owner's manual).
    // shortcut: 125 mm rod from memory.
    id: 'yz250', fuelSystem: 'carb', twoStroke: true, pipeRpm: 8000, shake: 1,
    gearbox: { label: 'YZ250 5-speed', ratios: [1.929, 1.533, 1.278, 1.091, 0.952], final: 10.714, tyreM: 0.33, kg: 185, cd: 0.7, area: 0.65, crr: 0.02, eta: 0.9, shiftS: 0.12 },
    torqueShape: [[2500, 0.35], [4500, 0.5], [6000, 0.72], [7000, 0.92]],
    sound: { pipeMs: [1.6, 1.6], muffler: 2600, rasp: 1, body: 380, lump: 0.3, formants: [700, 2600], sharp: 0.9, drive: 0.8, intake: 0.4, skew: 0, whistle: 0, crackle: 0.3, lope: 0.2, level: 1.4 },
    look: { block: '#7b7c78', cover: '#2a2a2a', finish: 'satin', plenum: '#2a2a2a', coils: 'none', spark: 'coil', race: true },
    name: 'Yamaha YZ250', car: 'Yamaha YZ250 motocross (2019–)', layout: 'I', configLabel: '1-cyl 2-stroke, reed valve',
    cylinders: 1, displacementCc: 249, boreMm: 66.4, strokeMm: 72, rodMm: 125, compression: 8.9,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'No valves: reed intake, transfer + exhaust ports, YPVS power valve',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Keihin PWK38S carburettor, crankcase pumping',
    firingOrder: [1], ...inline(1), numberingNote: 'Two-stroke: fires every 360°, the expansion chamber "comes on the pipe" near 8,000 rpm.',
    peakHp: 46.1, peakHpRpm: 8500, peakNm: 40, peakNmRpm: [7600, 7600], redline: 9800, idle: 1600,
  },
  {
    // Stihl MS 500i, owner's manual: 79.2 cm³, 5.0 kW (6.8 PS), idle 3,000 ± 50, 6.2 kg, 3/8" 7-tooth sprocket. Bore and stroke are not in it:
    // 52 × 37.3 mm is the pair that gives its displacement. shortcut: rod, compression and torque curve are typical of the class.
    id: 'ms500i', architecture: 'piston-2stroke', fuelSystem: 'port', twoStroke: true, shake: 0.9, starters: ['recoil-pull'], crankRpm: 700,
    torqueShape: [[3000, 0.55], [5000, 0.74], [6500, 0.9]],
    sound: { pipeMs: [1.1, 1.1], muffler: 3000, rasp: 0.95, body: 460, lump: 0.35, formants: [820, 2900], sharp: 0.95, drive: 0.85, intake: 0.35, skew: 0, whistle: 0, crackle: 0.1, lope: 0.18, level: 1.3 },
    look: { block: '#b9b8b0', cover: '#2b2c2e', finish: 'satin', plenum: '#26272a', coils: 'none', spark: 'coil', race: true, finned: true },
    name: 'Stihl MS 500i', car: 'Professional chainsaw (2019–), 6.2 kg', layout: 'I', configLabel: '1-cyl 2-stroke, electronic injection',
    cylinders: 1, displacementCc: 79.2, boreMm: 52, strokeMm: 37.3, rodMm: 66, compression: 9.5,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'No valves: piston ports, stratified transfers',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Electronic crankcase fuel injection, no carburettor',
    firingOrder: [1], ...inline(1), numberingNote: 'Two-stroke: fires every 360°. The injector meters fuel straight into the crankcase, so there is no choke to set.',
    peakHp: 6.7, peakHpRpm: 10000, peakNm: 5.2, peakNmRpm: [7800, 7800], redline: 14000, idle: 3000,
  },
  {
    // O.S. Speed B2104: 3.49 cm³, 16.27 × 16.80 mm, 2.68 PS @ 34,000 rpm, 4,000–42,000 rpm, 352 g (O.S. / e1rc.com data sheet).
    // shortcut: rod, compression and the curve below the power peak are typical of a .21 off-road engine on an EFRA 2155 pipe.
    id: 'b2104', architecture: 'piston-2stroke', fuelSystem: 'carb', twoStroke: true, glow: true, pipeRpm: 32000, shake: 0.8, starters: ['bump-box', 'pull-start'], crankRpm: 3200,
    torqueShape: [[5000, 0.36], [12000, 0.5], [18000, 0.66], [24000, 0.9]],
    sound: { pipeMs: [0.55, 0.55], muffler: 5200, rasp: 1, body: 900, lump: 0.3, formants: [1500, 4300], sharp: 1, drive: 0.8, intake: 0.25, skew: 0, whistle: 0, crackle: 0.12, lope: 0.3, level: 1.2 },
    look: { block: '#24262a', cover: '#1c2f57', finish: 'satin', plenum: '#1b1c1f', coils: 'none', race: true, finned: true },
    name: 'O.S. Speed B2104', car: '1:8 nitro buggy, 352 g', layout: 'I', configLabel: '1-cyl 2-stroke, glow ignition',
    cylinders: 1, displacementCc: 3.49, boreMm: 16.27, strokeMm: 16.8, rodMm: 29, compression: 11,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'No valves: 3-port liner, drum intake through the crankshaft',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: '22E two-needle slide carburettor',
    firingOrder: [1], ...inline(1), numberingNote: 'Two-stroke with no spark: the platinum coil of the T-P3 glow plug lights methanol and nitromethane.',
    peakHp: 2.64, peakHpRpm: 34000, peakNm: 0.59, peakNmRpm: [28500, 28500], redline: 42000, idle: 4500,
  },
  {
    // Harley-Davidson Milwaukee-Eight 114: 1868 cc, 102 × 114.3 mm, 10.5:1, one shared crankpin (fork-and-blade rods).
    // H-D: 155 Nm @ 3,250 rpm; ~94 hp @ 5,020. The 161 Nm @ 3,000 often quoted is the US rating. shortcut: rod length from memory.
    id: 'm8114', fuelSystem: 'port', shake: 0.75,
    gearbox: { label: 'Cruiser 6-speed (overall ratios)', ratios: [9.311, 6.454, 4.793, 3.882, 3.307, 2.79], final: 1, tyreM: 0.33, kg: 420, cd: 0.8, area: 0.85, crr: 0.015, eta: 0.9, shiftS: 0.3 },
    torqueShape: [[1500, 0.75], [2500, 0.92]],
    sound: { pipeMs: [3.5, 3.9], muffler: 900, rasp: 0.5, body: 110, lump: 0.2, formants: [160, 800], sharp: 0.6, drive: 0.6, intake: 0.3, skew: 0, whistle: 0, crackle: 0.25, lope: 0.45, level: 1.4 },
    look: { block: '#1e1e1e', cover: '#c9cac6', finish: 'gloss', plenum: '#c9cac6', coils: 'none', spark: 'coil', timer: true, race: true, finned: true },
    name: 'Harley-Davidson Milwaukee-Eight 114', car: 'Harley-Davidson Softail / Touring (2018–)', layout: 'V', configLabel: '45° V-twin, single crankpin',
    cylinders: 2, displacementCc: 1868, boreMm: 102, strokeMm: 114.3, rodMm: 190, compression: 10.5,
    valvetrain: 'OHV', valvesPerCyl: 4, valvetrainLabel: 'OHV pushrod, 4v per cylinder, single cam',
    plugsPerCyl: 2, stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated, sequential port injection',
    firingOrder: [1, 2], firingIntervals: [315, 405], bankOf: [22.5, -22.5], rowOf: [0, 0.3],
    numberingNote: 'Front cylinder = 1. Both rods share one crankpin, so the rear fires 315° after the front and the front 405° later: the uneven "potato" beat.',
    peakHp: 94, peakHpRpm: 5020, peakNm: 155, peakNmRpm: [3250, 3250], redline: 5500, idle: 900,
  },
  {
    id: 'g16e', fuelSystem: 'dual', torqueShape: [[1500, 0.55], [2000, 0.72], [2500, 0.88]], sound: { pipeMs: [2.6, 2.6], muffler: 1200, rasp: 0.55, body: 190, lump: 0.18, formants: [300, 1250], sharp: 0.45, drive: 0.6, intake: 0.25, skew: 0, whistle: 0.75, crackle: 0.55, lope: 0.1 }, look: { block: '#8c8d89', cover: '#161616', finish: 'satin', strip: '#161616', plenum: '#1c1c1c', coils: 'strip' }, name: 'Toyota G16E-GTS', car: 'Toyota GR Yaris (2020–2024 EU)', layout: 'I', configLabel: 'Inline-3',
    cylinders: 3, displacementCc: 1618, boreMm: 87.5, strokeMm: 89.7, rodMm: 148, compression: 10.5,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 12v, dual VVT-i',
    stockInduction: 'turbo', stockBoostBar: 1.4, inductionLabel: 'Single-scroll ball-bearing turbo (IHI), front-mount IC',
    firingOrder: [1, 2, 3], ...inline(3), numberingNote: 'Cyl 1 at the timing end. Even 240° intervals.',
    peakHp: 257, peakHpRpm: 6500, peakNm: 360, peakNmRpm: [3000, 4600], redline: 7200, idle: 850,
  },
  {
    // Yamaha YZF-R1 (2015–) CP4: 998 cc, 79 × 50.9 mm, 13.0:1, crossplane crank firing 270-180-90-180 (1-3-2-4).
    // Yamaha: 200 PS @ 13,500 rpm, 112.4 Nm @ 11,500, primary 67/41 × final 41/16. shortcut: rod length from memory.
    id: 'r1cp4', fuelSystem: 'port', shake: 0.3,
    gearbox: { label: 'R1 6-speed (quickshifter)', ratios: [2.6, 2.176, 1.842, 1.579, 1.381, 1.25], final: 4.187, tyreM: 0.31, kg: 280, cd: 0.6, area: 0.6, crr: 0.015, eta: 0.92, shiftS: 0.08, grip: 12 },
    torqueShape: [[4000, 0.6], [6000, 0.72], [8000, 0.82], [10000, 0.95]],
    sound: { pipeMs: [1.7, 1.7], muffler: 2600, rasp: 0.75, body: 260, lump: 0.1, formants: [420, 1900], sharp: 0.75, drive: 0.6, intake: 0.8, skew: 0, whistle: 0, crackle: 0.5, lope: 0.05, level: 1.15 },
    look: { block: '#3a3a3a', cover: '#2b2b2b', finish: 'satin', strip: '#1a1a1a', plenum: '#2b2b2b', coils: 'strip', intake: 'itb-box', race: true },
    name: 'Yamaha YZF-R1 CP4', car: 'Yamaha YZF-R1 (2015–)', layout: 'I', configLabel: 'Inline-4 crossplane',
    cylinders: 4, displacementCc: 998, boreMm: 79, strokeMm: 50.9, rodMm: 92, compression: 13.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 16v, finger followers',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated, ram air, YCC-T',
    firingOrder: [1, 3, 2, 4], firingIntervals: [270, 180, 90, 180], ...inline(4),
    numberingNote: 'Crossplane crank: pins at 90° steps, so it fires 270-180-90-180 like a V4 and sounds nothing like a flat-plane four.',
    peakHp: 197, peakHpRpm: 13500, peakNm: 112.4, peakNmRpm: [11500, 11500], redline: 14000, idle: 1300,
  },
  {
    id: 'k20c1', fuelSystem: 'direct', gearbox: { label: 'FK2 Type R 6MT', ratios: [3.625, 2.115, 1.529, 1.125, 0.911, 0.734], final: 3.842, tyreM: 0.3236, kg: 1382, cd: 0.33, area: 2.2, crr: 0.015, eta: 0.9, shiftS: 0.26, grip: 5.5 }, torqueShape: [[1500, 0.6], [2000, 0.85]], sound: { pipeMs: [2.1, 2.1], muffler: 2100, rasp: 0.65, body: 230, lump: 0.08, formants: [390, 1650], sharp: 0.4, drive: 0.3, intake: 0.3, skew: 0, whistle: 0.55, crackle: 0.15, lope: 0 }, look: { block: '#9a9b97', cover: '#b81d24', finish: 'crinkle', strip: '#141414', plenum: '#1a1a1a', coils: 'strip', lid: 'cover' }, name: 'Honda K20C1', car: 'Honda Civic Type R (FK2, 2015–2017)', layout: 'I', configLabel: 'Inline-4',
    cylinders: 4, displacementCc: 1996, boreMm: 86, strokeMm: 85.9, rodMm: 139, compression: 9.8,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 16v, VTEC (exhaust) + dual VTC',
    stockInduction: 'turbo', stockBoostBar: 1.6, inductionLabel: 'Single mono-scroll turbo',
    firingOrder: [1, 3, 4, 2], ...inline(4), numberingNote: 'Cyl 1 at the timing (right/passenger) end. Even 180° intervals.',
    peakHp: 306, peakHpRpm: 6500, peakNm: 400, peakNmRpm: [2500, 4500], redline: 7000, idle: 800, vtec: true,
  },
  {
    // Wikipedia "Toyota S engine", Generation 5: 210 PS @ 7600, 22.0 kgm (216 Nm) @ 6400, 11.5:1, 86 × 86 mm (MT spec).
    // shortcut: rod length 143 mm is the commonly quoted 3S figure, not from a Toyota spec sheet.
    id: '3sge', fuelSystem: 'port', torqueShape: [[1000, 0.7], [2500, 0.78], [4000, 0.86], [5200, 0.93]],
    sound: { pipeMs: [1.9, 1.9], muffler: 2600, rasp: 0.75, body: 240, lump: 0.06, formants: [540, 2500], sharp: 0.75, drive: 0.4, intake: 0.95, skew: 0, whistle: 0, crackle: 0.1, lope: 0.08 },
    look: { block: '#8f908b', cover: '#141414', finish: 'crinkle', strip: '#141414', plenum: '#b4b5b2', coils: 'strip' },
    name: 'Toyota 3S-GE BEAMS', car: 'Toyota Altezza RS200 (SXE10, 1998–2005) "Black Top"', layout: 'I', configLabel: 'Inline-4',
    cylinders: 4, displacementCc: 1998, boreMm: 86, strokeMm: 86, rodMm: 143, compression: 11.5,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 16v, dual VVT-i, titanium valves',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 3, 4, 2], ...inline(4), numberingNote: 'Cyl 1 at the timing-belt end. Even 180° intervals.',
    peakHp: 207, peakHpRpm: 7600, peakNm: 216, peakNmRpm: [6400, 6400], redline: 7800, idle: 750,
  },
  {
    // Mazda 13B-REW (FD3S RX-7): 2 × 654 cc, R = 105 mm, e = 15 mm, rotor width 80 mm, 9.0:1, sequential twin turbos,
    // 255 PS @ 6500 rpm / 294 Nm @ 5000 rpm for the 1992–95 car (Wikipedia, Mazda Wankel engine).
    id: '13brew', fuelSystem: 'port', torqueShape: [[1200, 0.5], [2500, 0.72], [3500, 0.88], [4200, 0.95]],
    gearbox: { label: 'FD RX-7 5-speed', ratios: [3.483, 2.015, 1.391, 1.0, 0.719], final: 4.1, tyreM: 0.315, kg: 1260, cd: 0.29, area: 1.8 },
    sound: { pipeMs: [1.5, 1.5], muffler: 2300, rasp: 1, body: 320, lump: 0.14, formants: [560, 2400], sharp: 0.92, drive: 0.75, intake: 0.35, skew: 0.65, whistle: 0.6, crackle: 0.65, lope: 0.3, level: 1.1 },
    look: { block: '#9b9c98', cover: '#1b1b1b', finish: 'satin', plenum: '#2a2a2a', coils: 'none' },
    name: 'Mazda 13B-REW', car: 'Mazda RX-7 (FD3S, 1992–2002)', layout: 'R', configLabel: '2-rotor Wankel',
    cylinders: 2, displacementCc: 1308, boreMm: 0, strokeMm: 0, rodMm: 0, compression: 9.0,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'No valves: side intake ports, peripheral exhaust ports',
    stockInduction: 'twin-turbo', stockBoostBar: 0.76, inductionLabel: 'Sequential twin-turbo (Hitachi HT12)',
    firingOrder: [1, 2], bankOf: [0, 0], rowOf: [0, 1], numberingNote: 'Each rotor fires once per shaft turn; rotor 2 fires 180° after rotor 1.',
    peakHp: 252, peakHpRpm: 6500, peakNm: 294, peakNmRpm: [5000, 5000], redline: 8000, idle: 750,
    rotary: { genRadiusMm: 105, eccMm: 15, widthMm: 80 },
  },
  {
    id: 'ej257', fuelSystem: 'port', torqueShape: [[1500, 0.45], [2500, 0.62], [3200, 0.88]], sound: { pipeMs: [3.0, 3.3], muffler: 850, rasp: 0.35, body: 140, lump: 0.12, headerMs: [0, 0.6, 2.8, 3.4], formants: [210, 880], sharp: 0.45, drive: 0.5, intake: 0.2, skew: 0.25, whistle: 0.5, crackle: 0.2, lope: 0.18 }, look: { block: '#a2a39e', cover: '#1a1a1a', finish: 'satin', plenum: '#b3171f', coils: 'strip', tmic: true }, name: 'Subaru EJ257', car: 'Subaru Impreza WRX STI (MY04–07 USDM)', layout: 'F', configLabel: 'Flat-4 boxer (180°)',
    cylinders: 4, displacementCc: 2457, boreMm: 99.5, strokeMm: 79, rodMm: 130.5, compression: 8.2,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 16v, AVCS',
    stockInduction: 'turbo', stockBoostBar: 1.0, inductionLabel: 'Single turbo (top-mount IC)',
    firingOrder: [1, 3, 2, 4], ...alternatingBanks(4, -90, 90, 0.5),
    numberingNote: 'Odd cylinders (1, 3) on the right bank, even (2, 4) on the left; 1 & 2 at the front.',
    peakHp: 300, peakHpRpm: 6000, peakNm: 407, peakNmRpm: [4000, 4000], redline: 7000, idle: 800,
  },
  {
    id: 'ea855', fuelSystem: 'dual', torqueShape: [[1000, 0.62], [1250, 0.74], [1500, 0.9]], sound: { pipeMs: [2.7, 2.7], muffler: 1350, rasp: 0.6, body: 170, lump: 0.1, formants: [340, 1450], sharp: 0.6, drive: 0.55, intake: 0.3, skew: 0, whistle: 0.45, crackle: 0.55, lope: 0.05 }, look: { block: '#8d8e8a', cover: '#b3171f', finish: 'satin', strip: '#151515', plenum: '#1a1a1a', coils: 'strip' }, name: 'Audi 2.5 TFSI (EA855 evo)', car: 'Audi RS3 (8V) / TT RS (8S)', layout: 'I', configLabel: 'Inline-5',
    cylinders: 5, displacementCc: 2480, boreMm: 82.5, strokeMm: 92.8, rodMm: 144, compression: 10.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 20v, AVS',
    stockInduction: 'turbo', stockBoostBar: 1.35, inductionLabel: 'Single turbo',
    firingOrder: [1, 2, 4, 5, 3], ...inline(5), numberingNote: 'Cyl 1 at the pulley end; the timing chains run at the gearbox end. Even 144° intervals.',
    peakHp: 394, peakHpRpm: 5850, peakNm: 480, peakNmRpm: [1700, 5850], redline: 7000, idle: 750,
  },
  {
    id: '2jz', fuelSystem: 'port', gearbox: { label: 'Getrag V160 6-speed', ratios: [3.827, 2.36, 1.685, 1.312, 1.0, 0.793], final: 3.133, tyreM: 0.33, kg: 1570, cd: 0.31, area: 1.9 }, torqueShape: [[1200, 0.55], [2000, 0.7], [2800, 0.86], [3500, 0.95]], sound: { pipeMs: [3.1, 3.1], muffler: 1250, rasp: 0.3, body: 150, lump: 0.05, formants: [250, 1120], sharp: 0.55, drive: 0.35, intake: 0.25, skew: 0, whistle: 0.95, crackle: 0.05, lope: 0 }, look: { block: '#8d8e8a', cover: '#5d7c8a', finish: 'crinkle', strip: '#151515', plenum: '#b7b8b5', coils: 'strip', lid: 'cover' }, name: 'Toyota 2JZ-GTE', car: 'Toyota Supra A80 Mk4 Turbo (USDM, 1993–1998)', layout: 'I', configLabel: 'Inline-6',
    cylinders: 6, displacementCc: 2997, boreMm: 86, strokeMm: 86, rodMm: 142, compression: 8.5,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v',
    stockInduction: 'twin-turbo', stockBoostBar: 0.85, inductionLabel: 'Sequential twin-turbo',
    firingOrder: [1, 5, 3, 6, 2, 4], ...inline(6), numberingNote: 'Cyl 1 at the timing end. Even 120° intervals.',
    peakHp: 320, peakHpRpm: 5600, peakNm: 427, peakNmRpm: [4000, 4000], redline: 6800, idle: 750,
  },
  {
    // Nissan RB26DETT (R32 Skyline GT-R): 2568 cc, 86 × 73.7 mm, 8.5:1, twin parallel ceramic T28 turbos,
    // six individual throttle bodies, quoted 280 PS @ 6800 rpm / 353 Nm @ 4400 rpm; the R33 made 368 Nm and the R34 392 Nm.
    // shortcut: 121.5 mm rod is the commonly quoted figure, not a Nissan document.
    id: 'rb26', fuelSystem: 'port', gearbox: { label: 'R32 GT-R 5-speed', ratios: [3.214, 1.925, 1.302, 1.0, 0.752], final: 4.111, tyreM: 0.32, kg: 1430, cd: 0.4, area: 1.9, grip: 10 }, torqueShape: [[1200, 0.5], [2500, 0.7], [3500, 0.9]],
    sound: { pipeMs: [2.4, 2.4], muffler: 1900, rasp: 0.6, body: 200, lump: 0.07, formants: [330, 1500], sharp: 0.68, drive: 0.5, intake: 0.65, skew: 0, whistle: 0.7, crackle: 0.35, lope: 0.04 },
    look: { block: '#6d6e6b', cover: '#2e3033', finish: 'crinkle', strip: '#161616', plenum: '#a9aaa6', coils: 'strip', lid: '#3a3d40' },
    name: 'Nissan RB26DETT', car: 'Nissan Skyline GT-R (R32, 1989–1994)', layout: 'I', configLabel: 'Inline-6',
    cylinders: 6, displacementCc: 2568, boreMm: 86, strokeMm: 73.7, rodMm: 121.5, compression: 8.5,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v, six throttle bodies',
    stockInduction: 'twin-turbo', stockBoostBar: 0.7, inductionLabel: 'Parallel twin-turbo (ceramic T28)',
    firingOrder: [1, 5, 3, 6, 2, 4], ...inline(6), numberingNote: 'Cyl 1 at the timing-belt end. Even 120° intervals.',
    peakHp: 276, peakHpRpm: 6800, peakNm: 353, peakNmRpm: [4400, 4400], redline: 8000, idle: 900,
  },
  {
    // Cummins 6.7L ISB High Output (2025 Ram HD): 6.69 L, 107 × 124 mm, 16.2:1, Holset HE300VG VGT, common-rail.
    // 430 hp @ 2,800 rpm, 1,075 lb-ft (1,458 Nm) @ 1,800, governed ~3,200. TorqueFlite HD (ZF) 8-speed. shortcut: rod length and boost from memory.
    id: 'cummins67', fuelSystem: 'direct', diesel: true,
    gearbox: { label: 'TorqueFlite HD 8-speed (ZF)', ratios: [4.89, 3.123, 2.033, 1.639, 1.254, 1.0, 0.84, 0.639], final: 3.42, tyreM: 0.41, kg: 3500, cd: 0.45, area: 3.7, crr: 0.011, eta: 0.85, shiftS: 0.3 },
    torqueShape: [[800, 0.42], [1200, 0.72], [1500, 0.92], [2400, 0.86]],
    sound: { pipeMs: [4, 4], muffler: 700, rasp: 0.4, body: 120, lump: 0.08, formants: [180, 900], sharp: 0.85, drive: 0.55, intake: 0.3, skew: 0, whistle: 1, crackle: 0, lope: 0, level: 1.3 },
    look: { block: '#a3a4a0', cover: '#2a2a2a', finish: 'satin', plenum: '#a3a4a0', coils: 'none' },
    name: 'Cummins 6.7L ISB (HO)', car: 'Ram 2500 / 3500 HD (2025)', layout: 'I', configLabel: 'Inline-6 turbo diesel',
    cylinders: 6, displacementCc: 6690, boreMm: 107, strokeMm: 124, rodMm: 192, compression: 16.2,
    valvetrain: 'OHV', valvesPerCyl: 4, valvetrainLabel: 'OHV pushrod, 24v',
    stockInduction: 'turbo', stockBoostBar: 2.3, inductionLabel: 'Holset HE300VG variable-geometry turbo',
    firingOrder: [1, 5, 3, 6, 2, 4], ...inline(6), numberingNote: 'Cyl 1 at the front. Compression ignition: no spark, the injector fires near TDC.',
    peakHp: 430, peakHpRpm: 2800, peakNm: 1458, peakNmRpm: [1800, 1800], redline: 3200, idle: 750,
  },
  {
    id: '9a1', fuelSystem: 'direct', torqueShape: [[1000, 0.6], [2500, 0.75], [4000, 0.85], [5000, 0.92]], sound: { pipeMs: [1.5, 1.6], muffler: 3200, rasp: 0.85, body: 260, lump: 0.05, formants: [620, 2700], sharp: 0.85, drive: 0.4, intake: 0.9, skew: 0.05, whistle: 0, crackle: 0.2, lope: 0.05, level: 1.2 }, look: { block: '#a4a5a2', cover: '#1e1e1e', finish: 'satin', plenum: '#1a1a1a', coils: 'strip' }, name: 'Porsche 4.0 (9A1 MA1.75)', car: 'Porsche 911 GT3 (991.2)', layout: 'F', configLabel: 'Flat-6 boxer (180°)',
    cylinders: 6, displacementCc: 3996, boreMm: 102, strokeMm: 81.5, rodMm: 139, compression: 13.3,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v, VarioCam',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 6, 2, 4, 3, 5], ...splitBanks(6, -90, 90, 0.5),
    numberingNote: 'Porsche convention: cylinders 1–3 on the left bank, 4–6 on the right, 1 & 4 nearest the pulley end.',
    peakHp: 493, peakHpRpm: 8250, peakNm: 460, peakNmRpm: [6000, 6000], redline: 9000, idle: 900,
  },
  {
    id: 'vr38', fuelSystem: 'port', torqueShape: [[1500, 0.55], [2500, 0.82]], sound: { pipeMs: [3.6, 4.1], muffler: 760, rasp: 0.25, body: 120, lump: 0.1, formants: [165, 720], sharp: 0.22, drive: 0.2, intake: 0.15, skew: 0.15, whistle: 1, crackle: 0.1, lope: 0, level: 1.35 }, look: { block: '#9a9b98', cover: '#b9bab7', finish: 'satin', strip: '#b3171f', plenum: '#b9bab7', coils: 'strip' }, name: 'Nissan VR38DETT', car: 'Nissan GT-R (R35, 2017+)', layout: 'V', configLabel: '60° V6',
    cylinders: 6, displacementCc: 3799, boreMm: 95.5, strokeMm: 88.4, rodMm: 146, compression: 9.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v, CVTCS',
    stockInduction: 'twin-turbo', stockBoostBar: 1.05, inductionLabel: 'Parallel twin-turbo (IHI)',
    firingOrder: [1, 2, 3, 4, 5, 6], ...alternatingBanks(6, -30, 30, 0.28),
    numberingNote: 'Nissan convention: odd cylinders on the right bank, even on the left. Even 120° intervals.',
    peakHp: 565, peakHpRpm: 6800, peakNm: 633, peakNmRpm: [3300, 5800], redline: 7100, idle: 750,
  },
  {
    // Toyota 4GR-FSE: 2499 cc, 83 × 77 mm, 12.0:1, D-4 direct injection, 208 PS @ 6400 and 252 Nm @ 4800 (EEC, toyota-club.net); idle 650–750 rpm (repair manual).
    // Gear ratios, 1,570 kg and Cd 0.28 are from IS 250 listings. shortcut: redline, rod length, torque shape and the car's frontal area are estimates.
    id: '4grfse', fuelSystem: 'direct',
    gearbox: { label: 'IS 250 6AT', ratios: [3.52, 2.042, 1.4, 1.0, 0.716, 0.586], final: 4.1, tyreM: 0.317, kg: 1570, cd: 0.28, area: 2.15, eta: 0.87, shiftS: 0.3, grip: 6.5 },
    torqueShape: [[1000, 0.68], [2000, 0.83], [3000, 0.91], [3800, 0.965]],
    sound: { pipeMs: [1.5, 1.6], muffler: 1150, rasp: 0.2, body: 145, lump: 0.04, formants: [255, 1050], sharp: 0.4, drive: 0.18, intake: 0.6, skew: 0.06, whistle: 0, crackle: 0.03, lope: 0 },
    look: { block: '#a2a3a0', cover: '#1b1c1d', finish: 'satin', plenum: '#1d1e20', coils: 'strip' },
    name: 'Toyota 4GR-FSE', car: 'Lexus IS 250 (XE20, 2005–2013)', layout: 'V', configLabel: '60° V6',
    cylinders: 6, displacementCc: 2499, boreMm: 83, strokeMm: 77, rodMm: 147.5, compression: 12.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v, Dual VVT-i',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated, D-4 direct injection',
    firingOrder: [1, 2, 3, 4, 5, 6], ...alternatingBanks(6, -30, 30, 0.28),
    numberingNote: 'Toyota convention: odd cylinders on the right bank, even on the left. Even 120° intervals.',
    peakHp: 205, peakHpRpm: 6400, peakNm: 252, peakNmRpm: [4800, 4800], redline: 6600, idle: 700,
  },
  {
    id: 'ls3', fuelSystem: 'port', torqueShape: [[1000, 0.8], [2000, 0.87], [3200, 0.93]], sound: { pipeMs: [4.4, 4.9], muffler: 650, rasp: 0.3, body: 85, lump: 0.22, formants: [115, 500], sharp: 0.5, drive: 0.5, intake: 0.35, skew: 0.85, whistle: 0, crackle: 0.1, lope: 0.4 }, look: { block: '#a1a29e', cover: '#151515', finish: 'satin', plenum: '#161616', coils: 'side', leads: '#c8501f' }, name: 'Chevrolet LS3', car: 'Chevrolet Corvette (C6, 2008–2013)', layout: 'V', configLabel: '90° V8 cross-plane',
    cylinders: 8, displacementCc: 6162, boreMm: 103.25, strokeMm: 92, rodMm: 154.9, compression: 10.7,
    valvetrain: 'OHV', valvesPerCyl: 2, valvetrainLabel: 'OHV pushrod 16v, single cam-in-block',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 8, 7, 2, 6, 5, 4, 3], ...alternatingBanks(8, 45, -45, 0.28),
    numberingNote: 'GM convention: odd cylinders on the left (driver) bank, even on the right; 1 & 2 at the front. Cross-plane crank → uneven per-bank pulses.',
    peakHp: 430, peakHpRpm: 5900, peakNm: 575, peakNmRpm: [4600, 4600], redline: 6600, idle: 650,
  },
  {
    // Ferrari F136 FB (458 Italia): 4497 cc, 94 × 81 mm, 12.5:1, flat-plane, direct injection, 570 PS @ 9,000, 540 Nm @ 6,000.
    // shortcut: rod length from memory.
    id: 'f136', fuelSystem: 'direct',
    gearbox: { label: '458 7-speed DCT', ratios: [3.08, 2.18, 1.63, 1.29, 1.03, 0.84, 0.69], final: 5.14, tyreM: 0.34, kg: 1485, cd: 0.33, area: 1.95, crr: 0.012, eta: 0.9, shiftS: 0.12 },
    torqueShape: [[1000, 0.58], [2500, 0.7], [4000, 0.85], [5000, 0.95]],
    sound: { pipeMs: [1.5, 1.6], muffler: 3300, rasp: 0.85, body: 260, lump: 0.04, formants: [640, 2700], sharp: 0.88, drive: 0.4, intake: 0.8, skew: 0, whistle: 0, crackle: 0.3, lope: 0, level: 1.2 },
    look: { block: '#9b9c99', cover: '#c0141c', finish: 'crinkle', strip: '#b9bab7', plenum: '#c0141c', coils: 'strip' },
    name: 'Ferrari F136 FB', car: 'Ferrari 458 Italia', layout: 'V', configLabel: '90° V8 flat-plane',
    cylinders: 8, displacementCc: 4497, boreMm: 94, strokeMm: 81, rodMm: 142, compression: 12.5,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 32v, continuous VVT',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 5, 3, 7, 4, 8, 2, 6], ...splitBanks(8, -45, 45, 0.28),
    numberingNote: 'Ferrari convention: cylinders 1–4 on the right bank, 5–8 on the left. Flat-plane crank, bank-alternating 90° firing.',
    peakHp: 562, peakHpRpm: 9000, peakNm: 540, peakNmRpm: [6000, 6000], redline: 9000, idle: 1000,
  },
  {
    id: 'voodoo', fuelSystem: 'port', torqueShape: [[1000, 0.68], [2000, 0.75], [3000, 0.84], [4000, 0.94], [6000, 0.96]], sound: { pipeMs: [2.0, 2.15], muffler: 2300, rasp: 0.8, body: 200, lump: 0.08, formants: [360, 1600], sharp: 0.7, drive: 0.85, intake: 0.35, skew: 0.05, whistle: 0, crackle: 0.25, lope: 0.05, level: 1.1 }, look: { block: '#9c9d99', cover: '#141414', finish: 'satin', strip: '#141414', plenum: '#141414', coils: 'strip' }, name: 'Ford 5.2 Voodoo', car: 'Ford Mustang Shelby GT350 (2015–2020)', layout: 'V', configLabel: '90° V8 flat-plane',
    cylinders: 8, displacementCc: 5163, boreMm: 94, strokeMm: 93, rodMm: 150.7, compression: 12.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 32v, Ti-VCT',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 5, 4, 8, 3, 7, 2, 6], ...splitBanks(8, -45, 45, 0.28),
    numberingNote: 'Ford convention: cylinders 1–4 on the right bank, 5–8 on the left. Flat-plane crank → strict bank-alternating 90° firing.',
    peakHp: 526, peakHpRpm: 7500, peakNm: 582, peakNmRpm: [4750, 4750], redline: 8250, idle: 800,
  },
  {
    id: 'huracan', fuelSystem: 'dual', torqueShape: [[1000, 0.6], [2500, 0.7], [4000, 0.82], [5500, 0.93]], sound: { pipeMs: [1.8, 1.95], muffler: 2700, rasp: 0.75, body: 210, lump: 0.08, formants: [480, 2150], sharp: 0.8, drive: 0.5, intake: 0.6, skew: 0.35, whistle: 0, crackle: 0.75, lope: 0.05, level: 1.2 }, look: { block: '#7e7f7c', cover: '#1b1b1b', finish: 'satin', strip: '#262626', plenum: '#262626', coils: 'strip' }, name: 'Lamborghini 5.2 V10', car: 'Lamborghini Huracán Evo', layout: 'V', configLabel: '90° V10 odd-fire',
    cylinders: 10, displacementCc: 5204, boreMm: 84.5, strokeMm: 92.8, rodMm: 154, compression: 12.7,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 40v, dual VVT',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], firingIntervals: [90, 54, 90, 54, 90, 54, 90, 54, 90, 54],
    ...splitBanks(10, -45, 45, 0.28),
    numberingNote: 'Cylinders 1–5 on the right bank, 6–10 on the left. Non-split pins → alternating 90°/54° firing.',
    peakHp: 631, peakHpRpm: 8000, peakNm: 600, peakNmRpm: [6500, 6500], redline: 8500, idle: 900,
  },
  {
    id: 'f140ga', fuelSystem: 'direct', torqueShape: [[1000, 0.55], [2000, 0.68], [3500, 0.8], [5500, 0.92]], sound: { pipeMs: [1.4, 1.5], muffler: 3600, rasp: 0.9, body: 280, lump: 0.03, formants: [720, 3000], sharp: 0.92, drive: 0.3, intake: 0.85, skew: 0, whistle: 0, crackle: 0.15, lope: 0, level: 1.2 }, look: { block: '#9b9c99', cover: '#c0141c', finish: 'crinkle', strip: '#b9bab7', plenum: '#c0141c', coils: 'strip' }, name: 'Ferrari F140 GA', car: 'Ferrari 812 Superfast', layout: 'V', configLabel: '65° V12',
    cylinders: 12, displacementCc: 6496, boreMm: 94, strokeMm: 78, rodMm: 133, compression: 13.6,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 48v, variable geometry intake',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated',
    firingOrder: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10], ...splitBanks(12, -32.5, 32.5, 0.28),
    numberingNote: 'Ferrari convention: cylinders 1–6 on the right bank, 7–12 on the left. Even 60° intervals.',
    peakHp: 789, peakHpRpm: 8500, peakNm: 718, peakNmRpm: [7000, 7000], redline: 8900, idle: 1000,
  },
  {
    id: 'w16', fuelSystem: 'port', torqueShape: [[1000, 0.55], [1500, 0.8]], sound: { pipeMs: [3.9, 4.2], muffler: 560, rasp: 0.18, body: 95, lump: 0.06, formants: [135, 620], sharp: 0.2, drive: 0.15, intake: 0.2, skew: 0.1, whistle: 0.85, crackle: 0, lope: 0, level: 1.5 }, look: { block: '#a9aaa7', cover: '#b9bab7', finish: 'satin', strip: '#a4a5a2', plenum: '#a9aaa7', coils: 'side', intake: 'cac' }, name: 'Bugatti 8.0 W16', car: 'Bugatti Chiron', layout: 'W', configLabel: 'W16 (2 × 15° VR8 at 90°)',
    cylinders: 16, displacementCc: 7993, boreMm: 86, strokeMm: 86, rodMm: 142, compression: 9.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 64v (4 camshafts)',
    stockInduction: 'quad-turbo', stockBoostBar: 1.9, inductionLabel: 'Two-stage quad-turbo, water-to-air coolers, 32 port injectors',
    firingOrder: [1, 14, 9, 4, 7, 12, 15, 6, 13, 8, 3, 16, 11, 2, 5, 10], ...w16(),
    numberingNote: 'ApexCAD numbering: 1–8 on the left VR8 block, 9–16 on the right; within a block pistons zig-zag between the ±7.5° sub-rows. Even 45° intervals.',
    peakHp: 1479, peakHpRpm: 6700, peakNm: 1600, peakNmRpm: [2000, 6000], redline: 6700, idle: 900,
  },
  {
    // Tesla owner's manual (Model 3, en_cn, motor table): 3D7 rear motor 194 kW @ 5400 rpm, 340 Nm, 320 V,
    // "AC permanent magnet synchronous motor, liquid-cooled", 9:1 reduction.
    // shortcut: 6 poles / 36 slots and the 16,000 rpm limit (from the 225 km/h top speed at 9:1 on 18" wheels)
    // are illustrative, not Tesla figures.
    id: 'tesla3d7', name: 'Tesla 3D7 rear motor', car: 'Tesla Model 3 RWD (Shanghai-built, 2021+)', layout: 'E', configLabel: 'Electric · PM synchronous',
    cylinders: 0, displacementCc: 0, boreMm: 0, strokeMm: 0, rodMm: 0, compression: 0,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: '—',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Battery-electric, 9:1 reduction',
    firingOrder: [], bankOf: [], rowOf: [], numberingNote: '',
    peakHp: 260, peakHpRpm: 5400, peakNm: 340, peakNmRpm: [0, 5400], redline: 16000, idle: 0,
    sound: { pipeMs: [1, 1], muffler: 1000, rasp: 0, body: 100, lump: 0, formants: [500, 1500], sharp: 0, drive: 0, intake: 0, skew: 0, whistle: 0, crackle: 0, lope: 0 },
    look: { block: '#b9bab6', cover: '#b9bab6', finish: 'satin', plenum: '#b9bab6', coils: 'none' },
    electric: { type: 'Permanent-magnet synchronous, liquid-cooled', poles: 6, slots: 36, gearRatio: 9, maxRpm: 16000, volts: 320, wheelRadiusM: 0.335, vehicleKg: 1760, cd: 0.23, frontalM2: 2.22 },
  },
  {
    // BMW i4 M50 (G26, Gen 5 eDrive): two electrically excited synchronous machines, no magnets. Rear 230 kW / 365 Nm, front
    // 190 kW / 430 Nm, system 400 kW / 795 Nm; ratios 9.374 rear, 8.774 front; 398.5 V, 2,290 kg, Cd 0.25, 225 km/h, 0–100 3.9 s.
    // shortcut: 6 poles / 54 slots are representative, BMW does not publish them.
    id: 'i4m50', name: 'BMW Gen 5 eDrive (i4 M50)', car: 'BMW i4 M50 (G26, 2021–)', layout: 'E', configLabel: 'Electric · dual EESM (magnet-free)', architecture: 'ev-eesm',
    cylinders: 0, displacementCc: 0, boreMm: 0, strokeMm: 0, rodMm: 0, compression: 0,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: '—',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Battery-electric, single speed per axle',
    firingOrder: [], bankOf: [], rowOf: [], numberingNote: '',
    peakHp: 536, peakHpRpm: 4805, peakNm: 795, peakNmRpm: [0, 4805], redline: 17000, idle: 0,
    sound: { pipeMs: [1, 1], muffler: 1000, rasp: 0, body: 100, lump: 0, formants: [500, 1500], sharp: 0, drive: 0, intake: 0, skew: 0, whistle: 0, crackle: 0, lope: 0 },
    look: { block: '#b4b6b8', cover: '#1c69d4', finish: 'satin', plenum: '#b4b6b8', coils: 'none' },
    electric: {
      type: 'Electrically excited synchronous (EESM), brushed rotor supply', rotor: 'eesm', soundModes: true, poles: 6, slots: 54, gearRatio: 9.374, maxRpm: 17000, volts: 398.5, holdPower: true,
      wheelRadiusM: 0.348, vehicleKg: 2290, cd: 0.25, frontalM2: 2.35,
      rear: { kw: 230, nm: 365, ratio: 9.374, stackMm: 170 }, front: { kw: 190, nm: 430, ratio: 8.774, stackMm: 130 },
    },
  },
  {
    // Porsche Taycan Turbo S (MY25): 700 kW and 1,110 Nm with Launch Control, 570 kW otherwise, 0–100 2.4 s, 260 km/h.
    // Rear: 2-speed on a shiftable planetary set, 2nd 8.05:1; front: coaxial 8.05:1. First gear is 16.1:1 here (2.0 × 8.05);
    // Porsche's own text says "around 15:1". shortcut: 8 poles / 48 slots, and the split between the axles, are representative.
    id: 'taycan', name: 'Porsche Taycan Turbo S', car: 'Porsche Taycan Turbo S (J1.2, MY25)', layout: 'E', configLabel: 'Electric · dual PMSM, rear 2-speed', architecture: 'ev-2speed',
    cylinders: 0, displacementCc: 0, boreMm: 0, strokeMm: 0, rodMm: 0, compression: 0,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: '—',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Battery-electric, rear 2-speed automatic',
    firingOrder: [], bankOf: [], rowOf: [], numberingNote: '',
    peakHp: 939, peakHpRpm: 6022, peakNm: 1110, peakNmRpm: [0, 6022], redline: 16000, idle: 0,
    sound: { pipeMs: [1, 1], muffler: 1000, rasp: 0, body: 100, lump: 0, formants: [500, 1500], sharp: 0, drive: 0, intake: 0, skew: 0, whistle: 0, crackle: 0, lope: 0 },
    look: { block: '#a9abad', cover: '#a9abad', finish: 'satin', plenum: '#a9abad', coils: 'none' },
    electric: {
      type: 'Permanent-magnet synchronous, hairpin (front) / I-pin (rear) winding', rotor: 'ipm', poles: 8, slots: 48, gearRatio: 8.05, gears: [16.1, 8.05], normalKw: 570, maxRpm: 16000, volts: 725, holdPower: true,
      wheelRadiusM: 0.355, vehicleKg: 2370, cd: 0.22, frontalM2: 2.33,
      rear: { kw: 440, nm: 640, ratio: 8.05, stackMm: 210 }, front: { kw: 260, nm: 470, ratio: 8.05, stackMm: 140 },
    },
  },
  {
    // BMW S58B30T0 (M3 Competition G80, pre-LCI): 2,993 cc, 84 × 90 mm, 9.3:1, 375 kW @ 6,250, 650 Nm @ 2,750–5,500.
    // BMW training manual ST1926: 151.1 mm rod, valves 30.1 / 28.5 mm, lift 9.9 / 9.7 mm, VANOS 70° / 60°, rear chain,
    // two mono-scroll turbos (cyl 1–3 and 4–6), charge-air cooler built into the intake plenum. Ratios: BMW media information. shortcut: 1.7 bar boost is a secondary-source figure.
    id: 's58', fuelSystem: 'direct', torqueShape: [[1000, 0.5], [1500, 0.68], [2000, 0.85]],
    gearbox: { label: 'M Steptronic 8-speed', ratios: [5.0, 3.2, 2.143, 1.72, 1.314, 1.0, 0.823, 0.64], final: 3.154, tyreM: 0.336, kg: 1805, cd: 0.35, area: 2.3, crr: 0.013, eta: 0.9, shiftS: 0.12 },
    sound: { pipeMs: [2.5, 2.5], muffler: 1650, rasp: 0.7, body: 190, lump: 0.06, formants: [300, 1550], sharp: 0.62, drive: 0.62, intake: 0.3, skew: 0, whistle: 0.6, crackle: 0.7, lope: 0 },
    look: { block: '#8b8d8c', cover: '#17181a', finish: 'satin', strip: '#17181a', plenum: '#1c1d1f', coils: 'strip', intake: 'cac' },
    name: 'BMW S58B30', car: 'BMW M3 Competition (G80, 2021–2024)', layout: 'I', configLabel: 'Inline-6',
    cylinders: 6, displacementCc: 2993, boreMm: 84, strokeMm: 90, rodMm: 151.1, compression: 9.3,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 24v, Double-VANOS + Valvetronic',
    stockInduction: 'twin-turbo', stockBoostBar: 1.7, inductionLabel: 'Twin mono-scroll turbos, top-mount water-to-air cooler',
    firingOrder: [1, 5, 3, 6, 2, 4], ...inline(6), numberingNote: 'Cyl 1 at the front; the timing chain runs at the flywheel end. Even 120° intervals.',
    peakHp: 503, peakHpRpm: 6250, peakNm: 650, peakNmRpm: [2750, 5500], redline: 7200, idle: 750,
  },
  {
    // BMW S85B50 (E60 M5): 4,999 cc, 92 × 75.2 mm, 12.0:1, ten throttle bodies, 373 kW @ 7,750, 520 Nm @ 6,100, 8,250 rpm.
    // Common pins at 90° give 90°/54° firing. shortcut: 140.7 mm rod is not confirmed by a BMW document.
    id: 's85', fuelSystem: 'port', torqueShape: [[1000, 0.6], [2000, 0.72], [3500, 0.87], [4500, 0.93]],
    gearbox: { label: 'SMG III 7-speed', ratios: [3.985, 2.652, 1.806, 1.392, 1.159, 1.0, 0.833], final: 3.62, tyreM: 0.337, kg: 1830, cd: 0.31, area: 2.27, crr: 0.012, eta: 0.9, shiftS: 0.1 },
    sound: { pipeMs: [1.7, 1.85], muffler: 2900, rasp: 0.85, body: 220, lump: 0.07, formants: [520, 2300], sharp: 0.86, drive: 0.45, intake: 1, skew: 0.3, whistle: 0, crackle: 0.35, lope: 0.05, level: 1.2 },
    look: { block: '#8f918f', cover: '#1a1b1c', finish: 'crinkle', strip: '#1a1b1c', plenum: '#1b1b1d', coils: 'strip', intake: 'itb-box', carbon: true },
    name: 'BMW S85B50', car: 'BMW M5 / M6 (E60 / E63, 2005–2010)', layout: 'V', configLabel: '90° V10 odd-fire',
    cylinders: 10, displacementCc: 4999, boreMm: 92, strokeMm: 75.2, rodMm: 140.7, compression: 12.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 40v, inverted buckets, Double-VANOS',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated, ten throttle bodies',
    firingOrder: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], firingIntervals: [90, 54, 90, 54, 90, 54, 90, 54, 90, 54], ...splitBanks(10, -45, 45, 0.28),
    numberingNote: 'BMW convention: cylinders 1–5 on the right bank, 6–10 on the left. Shared crankpins → alternating 90°/54° firing.',
    peakHp: 500, peakHpRpm: 7750, peakNm: 520, peakNmRpm: [6100, 6100], redline: 8250, idle: 850,
  },
  {
    // Dodge 6.2 Supercharged HEMI (Hellcat): 6,166 cc, 103.9 × 90.9 mm, 9.5:1, 157.5 mm (6.200") rods, 2,380 cc IHI twin-screw.
    // 707 hp @ 6,000; 650 lb-ft (881 Nm) @ 4,000 with a 6,200 rpm limit. shortcut: boost 0.8 bar (11.6 psi) is the commonly quoted figure.
    id: 'hellcat', fuelSystem: 'port', torqueShape: [[1000, 0.72], [2000, 0.87], [3000, 0.96]],
    gearbox: { label: 'TorqueFlite 8HP90', ratios: [4.71, 3.14, 2.1, 1.67, 1.29, 1.0, 0.84, 0.67], final: 2.62, tyreM: 0.355, kg: 2020, cd: 0.38, area: 2.5, crr: 0.014, eta: 0.88, shiftS: 0.16 },
    sound: { pipeMs: [4.0, 4.5], muffler: 800, rasp: 0.45, body: 90, lump: 0.2, formants: [125, 580], sharp: 0.6, drive: 0.7, intake: 0.4, skew: 0.8, whistle: 0, crackle: 0.45, lope: 0.35 },
    look: { block: '#5b5d5e', cover: '#141414', finish: 'crinkle', plenum: '#121212', coils: 'side' },
    name: 'Dodge 6.2L Supercharged HEMI', car: 'Dodge Challenger SRT Hellcat (2015–2023)', layout: 'V', configLabel: '90° V8 cross-plane',
    cylinders: 8, displacementCc: 6166, boreMm: 103.9, strokeMm: 90.9, rodMm: 157.5, compression: 9.5,
    valvetrain: 'OHV', valvesPerCyl: 2, valvetrainLabel: 'OHV pushrod 16v, hydraulic roller cam',
    stockInduction: 'twin-screw-sc', stockBoostBar: 0.8, inductionLabel: '2,380 cc twin-screw supercharger',
    firingOrder: [1, 8, 4, 3, 6, 5, 7, 2], ...alternatingBanks(8, 45, -45, 0.28),
    numberingNote: 'Chrysler convention: odd cylinders on the left (driver) bank, even on the right; 1 & 2 at the front. Cross-plane crank.',
    peakHp: 707, peakHpRpm: 6000, peakNm: 881, peakNmRpm: [4000, 4800], redline: 6200, idle: 700,
  },
  {
    // Mazda R26B (787B, Le Mans 1991): 4 × 654 cc, e 15 / R 105 / width 80 mm, 10.0:1, 700 PS @ 9,000, 608 Nm (448 lb-ft) @ 6,500,
    // peripheral ports, three plugs per rotor, continuously variable telescopic intake. Firing order 1-3-2-4 (secondary source).
    // shortcut: trumpet travel, gearing and drag are representative.
    id: 'r26b', fuelSystem: 'port', torqueShape: [[2000, 0.55], [4000, 0.78], [5500, 0.94]],
    gearbox: { label: 'Mazda/Porsche 5-speed', ratios: [2.2, 1.62, 1.27, 1.04, 0.86], final: 3.6, tyreM: 0.34, kg: 910, cd: 0.4, area: 1.75, crr: 0.014, eta: 0.92, shiftS: 0.16, grip: 12 },
    sound: { pipeMs: [1.05, 1.05], muffler: 4000, rasp: 1, body: 420, lump: 0.05, formants: [820, 3100], sharp: 1, drive: 0.85, intake: 0.7, skew: 0, whistle: 0, crackle: 0.8, lope: 0.35, level: 1.05 },
    look: { block: '#a9aaa7', cover: '#1b1b1b', finish: 'satin', plenum: '#c4c5c2', coils: 'none', race: true },
    name: 'Mazda R26B', car: 'Mazda 787B (Le Mans winner, 1991)', layout: 'R', configLabel: '4-rotor Wankel',
    cylinders: 4, displacementCc: 2616, boreMm: 0, strokeMm: 0, rodMm: 0, compression: 10.0,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'No valves: peripheral intake and exhaust ports',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Naturally aspirated, telescopic trumpets',
    firingOrder: [1, 3, 2, 4], bankOf: [0, 0, 0, 0], rowOf: [0, 1, 2, 3], numberingNote: 'Each rotor fires once per shaft turn; the four fire 90° apart in the order 1-3-2-4.',
    peakHp: 690, peakHpRpm: 9000, peakNm: 608, peakNmRpm: [6500, 6500], redline: 9000, idle: 1400,
    rotary: { genRadiusMm: 105, eccMm: 15, widthMm: 80, phases: [0, 180, 90, 270], plugs: 3, peripheral: true, trumpets: true },
  },
  {
    // Ford-Cosworth DFV, late 1982 trim: 2,993 cc, 85.67 × 64.90 mm, flat-plane, gear-driven cams, 16°/16° valves, 34.5 / 29 mm.
    // Sources give 1-8-3-6-4-5-2-7, rod 132.84 mm, 11.0:1 for later engines. shortcut: valve lift and the torque curve are representative.
    id: 'dfv', eraLabel: 'Late (1982)', fuelSystem: 'port', torqueShape: [[4000, 0.55], [6000, 0.76], [7500, 0.92]],
    gearbox: { label: 'Hewland FGA 5-speed', ratios: [2.36, 1.75, 1.4, 1.17, 1.0], final: 3.7, tyreM: 0.33, kg: 660, cd: 0.8, area: 1.45, crr: 0.016, eta: 0.92, shiftS: 0.18, grip: 12 },
    sound: { pipeMs: [1.15, 1.2], muffler: 4200, rasp: 1, body: 300, lump: 0.05, formants: [760, 3000], sharp: 1, drive: 0.7, intake: 1, skew: 0, whistle: 0, crackle: 0.5, lope: 0.45, level: 1.15 },
    look: { block: '#a5a6a2', cover: '#202123', finish: 'crinkle', plenum: '#c9cac6', coils: 'none', spark: 'distributor', leads: '#1b1b1c', cap: '#b4461f', intake: 'itb', race: true },
    name: 'Ford-Cosworth DFV', car: 'Lotus 49 to McLaren MP4 (Formula 1, 1967–1982)', layout: 'V', configLabel: '90° V8 flat-plane',
    cylinders: 8, displacementCc: 2993, boreMm: 85.67, strokeMm: 64.9, rodMm: 132.84, compression: 11.0,
    valvetrain: 'DOHC', valvesPerCyl: 4, valvetrainLabel: 'DOHC 32v, gear-driven cams, 32° included angle',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Lucas mechanical injection, eight open trumpets',
    firingOrder: [1, 8, 3, 6, 4, 5, 2, 7], ...splitBanks(8, -45, 45, 0.28),
    numberingNote: 'Cosworth convention: cylinders 1–4 on the right bank, 5–8 on the left. Flat-plane crank, bank-alternating 90° firing.',
    peakHp: 510, peakHpRpm: 11200, peakNm: 355, peakNmRpm: [8800, 8800], redline: 11400, idle: 1800, drySump: true,
  },
  {
    // Porsche Type 912 (917K, 4.5): 4,494 cm³, 85 × 66 mm, 10.5:1, 580 PS @ 8,400, 510 Nm, valves 47.5 / 40.5 mm, two plugs per
    // cylinder, 118 mm bore spacing, power and cams off a gear in the middle of the crank, six throws shared by opposite pistons.
    // Firing order 1-9-5-12-3-8-6-10-2-7-4-11 comes from a secondary source; it is the one consistent with those shared throws.
    // shortcut: rod length, valve angles, exhaust lift and gearing are representative.
    id: 'p912', fuelSystem: 'port', torqueShape: [[2500, 0.55], [4000, 0.72], [5500, 0.92]],
    gearbox: { label: '917 5-speed', ratios: [2.5, 1.65, 1.22, 0.96, 0.8], final: 4.3, tyreM: 0.34, kg: 880, cd: 0.46, area: 1.65, crr: 0.015, eta: 0.92, shiftS: 0.24, grip: 12 },
    sound: { pipeMs: [1.25, 1.35], muffler: 3800, rasp: 0.95, body: 270, lump: 0.05, formants: [640, 2700], sharp: 0.92, drive: 0.6, intake: 1, skew: 0.05, whistle: 0, crackle: 0.45, lope: 0.4, level: 1.15 },
    look: { block: '#b3b2a8', cover: '#a8a79c', finish: 'satin', plenum: '#d0d1cd', coils: 'none', spark: 'distributor', leads: '#a8391e', cap: '#a3221c', intake: 'itb', race: true, finned: true, fan: true },
    name: 'Porsche Type 912', car: 'Porsche 917K 4.5 (Le Mans winner, 1970)', layout: 'F', configLabel: '180° flat-12, air-cooled',
    cylinders: 12, displacementCc: 4494, boreMm: 85, strokeMm: 66, rodMm: 130, compression: 10.5,
    valvetrain: 'DOHC', valvesPerCyl: 2, valvetrainLabel: 'DOHC 24v, cams driven from the crank centre',
    stockInduction: 'NA', stockBoostBar: 0, inductionLabel: 'Bosch Kugelfischer mechanical injection',
    firingOrder: [1, 9, 5, 12, 3, 8, 6, 10, 2, 7, 4, 11],
    bankOf: Array.from({ length: 12 }, (_, i) => (i < 6 ? -90 : 90)), rowOf: Array.from({ length: 12 }, (_, i) => (i % 6) * 1.16 + (i % 6 > 2 ? 0.7 : 0) + (i < 6 ? 0 : 0.2)),
    numberingNote: 'Cylinders 1–6 on one bank, 7–12 opposite (1 faces 7). Opposite pistons share a crankpin: a 180° V12, not a boxer.',
    peakHp: 572, peakHpRpm: 8400, peakNm: 510, peakNmRpm: [6600, 6600], redline: 8700, idle: 1100, plugsPerCyl: 2, drySump: true, driveAt: 'centre',
  },
  {
    // Rolls-Royce Trent XWB. EASA TCDS E.111 issue 12: architecture, 100 % speeds, ratings, TGT limits, dry weights, shaft directions.
    // Rolls-Royce / Wikipedia: 22 blades, 3.00 m fan, 9.6:1 bypass, 50:1 pressure ratio, 1,436 kg/s, 5,812 mm long.
    // shortcut: idle speeds, take-off fuel flow and the shaft power behind peakHp / peakNm (1,436 kg/s through a 1.5:1 fan) are estimates.
    id: 'trentxwb', eraLabel: 'XWB-84', architecture: 'turbofan-3spool', starters: ['air-turbine'],
    jet: {
      fanMm: 3000, blades: 22, lengthMm: 5812, dryKg: 7277, bpr: 9.6, opr: 50, airKgS: 1436, nozzles: 20, stages: { ipc: 8, hpc: 6, hpt: 1, ipt: 2, lpt: 6 },
      n100: [2700, 8200, 12600], idle: [22, 48, 62], mct: [96.8, 98.5, 96.4], toga: [99.1, 100.1, 98.2],
      thrustKn: 375, mctKn: 317.6, tgt: { start: 700, mct: 850, toga: 900, over: 920 }, fuelKgS: 2.9,
    },
    sound: { pipeMs: [4, 4], muffler: 2200, rasp: 0.2, body: 120, lump: 0, formants: [180, 900], sharp: 0.2, drive: 0.2, intake: 0.6, skew: 0, whistle: 1, crackle: 0, lope: 0, level: 1 },
    look: { block: '#8d9095', cover: '#5b5e63', finish: 'satin', plenum: '#2a2c30', coils: 'none', race: true },
    name: 'Rolls-Royce Trent XWB', car: 'Airbus A350-900', layout: 'T', configLabel: 'Three-shaft turbofan, 9.6:1 bypass',
    cylinders: 0, displacementCc: 0, boreMm: 3000, strokeMm: 0, rodMm: 0, compression: 50,
    valvetrain: 'OHC', valvesPerCyl: 0, valvetrainLabel: 'None', stockInduction: 'NA', stockBoostBar: 0, inductionLabel: '22 swept titanium fan blades',
    firingOrder: [], bankOf: [], rowOf: [], numberingNote: 'Three concentric shafts. Seen from the rear, LP and IP turn counter-clockwise and HP clockwise.',
    peakHp: 73000, peakHpRpm: 2676, peakNm: 194200, peakNmRpm: [2676, 2676], redline: 2676, idle: 594,
  },
];

/**
 * Head hardware, timing drive and cam card per engine. Published: LS3 (Chevrolet: .551/.522", 204/211° @ .050", 117° LSA,
 * 2.165/1.590" valves), 2JZ-GTE USDM (8.25/8.25 mm, 233/233° advertised), RB26 (7.3/7.8 mm, 232/240° advertised).
 * Advertised durations are taken 38° shorter at 0.050". shortcut: everything marked est is representative of the
 * type, not a factory figure; replace when a service manual is at hand.
 */
const cam = (inLift: number, exLift: number, inDur: number, exDur: number, icl: number, ecl: number, valveIn: number, valveEx: number, angleIn: number, angleEx = angleIn, more: Partial<CamCard> = {}): CamCard =>
  ({ inLift, exLift, inDur, exDur, icl, ecl, valveIn, valveEx, angleIn, angleEx, ...more });
const est = true;
const HEADS: Record<string, [ValvetrainType, TimingDrive, CamCard]> = {
  gcv160: ['sohc-rocker', 'belt-front', cam(5, 5, 200, 200, 106, 106, 25, 23, 0, 0, { est })],
  m8114: ['ohv-pushrod', 'chain-front', cam(11.7, 11.7, 207, 215, 106, 112, 40, 33, 0, 0, { est })],
  g16e: ['dohc-finger-follower', 'chain-front', cam(10, 9.5, 205, 200, 122, 114, 33, 28, 17, 17, { vvtIn: 40, vvtEx: 25, est })],
  r1cp4: ['dohc-finger-follower', 'chain-front', cam(9.5, 8.5, 246, 238, 105, 105, 33, 26.5, 14, 14, { est })],
  k20c1: ['dohc-vtec-exhaust', 'chain-front', cam(10, 8, 200, 180, 122, 114, 35, 30, 17.5, 17.5, { vvtIn: 40, vvtEx: 25, vtec: { lift: 10.7, dur: 214 }, est })],
  '3sge': ['dohc-bucket', 'belt-front', cam(10.3, 10, 218, 212, 118, 110, 35, 29.5, 11.25, 11.25, { vvtIn: 35, vvtEx: 20, est })],
  ej257: ['dohc-bucket', 'belt-front', cam(9.5, 9.5, 214, 218, 122, 114, 36, 32, 20.5, 20.5, { vvtIn: 30, est })],
  ea855: ['dohc-finger-follower', 'chain-rear', cam(10.7, 10, 200, 196, 120, 114, 33.8, 28, 16, 16, { vvtIn: 40, vvtEx: 25, est })],
  '2jz': ['dohc-bucket', 'belt-front', cam(8.25, 8.25, 195, 195, 112, 112, 33.6, 29, 22.5)],
  rb26: ['dohc-bucket', 'belt-front', cam(7.3, 7.8, 194, 202, 113, 113, 34.5, 30, 23)],
  cummins67: ['ohv-pushrod', 'gear-drive', cam(10.5, 11.5, 180, 195, 112, 116, 34, 34, 0, 0, { est })],
  '9a1': ['dohc-finger-follower', 'chain-front', cam(13, 12.4, 242, 236, 116, 110, 41, 34, 15, 15, { vvtIn: 30, vvtEx: 15, est })],
  vr38: ['dohc-bucket', 'chain-front', cam(10, 10, 208, 208, 120, 114, 37, 32, 16, 16, { vvtIn: 35, est })],
  // timing published as intake −6..34° BTDC / 70..30° ABDC, exhaust 57..22° BBDC / 3..38° ATDC; lift and valve sizes estimated
  '4grfse': ['dohc-finger-follower', 'chain-front', cam(9.8, 9.6, 206, 202, 128, 117, 33, 27.5, 15, 15, { vvtIn: 40, vvtEx: 35, est })],
  ls3: ['ohv-pushrod', 'chain-front', cam(14, 13.26, 204, 211, 117, 117, 55, 40.4, 15)],
  f136: ['dohc-bucket', 'chain-front', cam(11, 10.5, 228, 224, 116, 110, 37, 31, 17, 17, { vvtIn: 30, vvtEx: 20, est })],
  voodoo: ['dohc-finger-follower', 'chain-front', cam(14, 14, 232, 232, 118, 114, 38, 32, 15, 15, { vvtIn: 30, vvtEx: 20, est })],
  huracan: ['dohc-finger-follower', 'chain-rear', cam(11, 11, 226, 222, 118, 112, 34, 29, 16, 16, { vvtIn: 35, vvtEx: 20, est })],
  f140ga: ['dohc-bucket', 'chain-front', cam(11.5, 11, 230, 226, 114, 110, 37, 31, 17, 17, { vvtIn: 25, vvtEx: 15, est })],
  s58: ['dohc-finger-follower', 'chain-rear', cam(9.9, 9.7, 235, 224, 129, 120, 30.1, 28.5, 16, 16, { vvtIn: 70, vvtEx: 60 })],
  s85: ['dohc-bucket', 'chain-front', cam(11.7, 11.5, 230, 226, 128, 118, 35, 30.5, 15, 15, { vvtIn: 60, vvtEx: 37, est })],
  hellcat: ['ohv-pushrod', 'chain-front', cam(14.5, 13.6, 221, 225, 118, 116, 54.3, 42, 17, 17)],
  dfv: ['dohc-bucket', 'gear-drive', cam(10.4, 10, 258, 254, 102, 104, 34.5, 29, 16, 16, { est })],
  p912: ['dohc-bucket', 'gear-drive', cam(12.1, 10.5, 262, 246, 104, 106, 47.5, 40.5, 32, 33, { est })],
  w16: ['dohc-finger-follower', 'chain-rear', cam(9.5, 9, 196, 194, 120, 114, 32, 28, 13, 13, { vvtIn: 30, vvtEx: 15, est })],
};
const JET84 = BASE.find(b => b.id === 'trentxwb')!.jet!;
/** Other states of tune of the same engine, switched in the viewport. */
const ERAS: Record<string, Partial<EnginePreset>[]> = {
  // 1967 debut (Zandvoort): sources give 405–410 bhp @ 9,000; 366 Nm @ 7,000 is the 1968 figure
  dfv: [{ eraLabel: '1967 debut', car: 'Lotus 49 (Formula 1, 1967)', compression: 11.5, peakHp: 410, peakHpRpm: 9000, peakNm: 366, peakNmRpm: [7000, 7000], redline: 9500, idle: 1500, torqueShape: [[3500, 0.55], [5000, 0.76], [6200, 0.94]] }],
  trentxwb: [{
    eraLabel: 'XWB-97', car: 'Airbus A350-1000', peakHp: 86000, peakHpRpm: 2816, peakNm: 217500, peakNmRpm: [2816, 2816], redline: 2816,
    jet: { ...JET84, dryKg: 7549, mct: [100.4, 100.6, 97.6], toga: [104.3, 102.6, 99.9], thrustKn: 431, mctKn: 369.6, fuelKgS: 3.4 },
  }],
};
/** Flywheel, clutch and (automatic) flexplate + converter: kg, rim radius mm. The mass is set so that idle to redline in neutral takes as long as on the real engine. */
const FLYWHEEL: Record<string, [number, number]> = {
  gcv160: [4.85, 75], yz250: [1.32, 55], ms500i: [0.145, 42], b2104: [0.06, 17], m8114: [6.45, 150], g16e: [12.5, 120], r1cp4: [2.3, 70], k20c1: [14.7, 125], '3sge': [6.9, 125],
  '13brew': [6.8, 135], ej257: [13.5, 130], ea855: [18.9, 130], '2jz': [14.4, 140], rb26: [8.7, 140], cummins67: [105, 190], '9a1': [12.8, 130], vr38: [18.4, 135], '4grfse': [12.5, 130], ls3: [20.9, 155],
  f136: [11.6, 130], voodoo: [12.3, 150], huracan: [13.5, 125], f140ga: [14.7, 130], w16: [54, 150], s58: [21.5, 130], s85: [15, 115], hellcat: [41.7, 165], r26b: [21.6, 105], dfv: [7.6, 92], p912: [15, 110],
};
export const ENGINES: EnginePreset[] = BASE.map(b => {
  const h = HEADS[b.id], w = FLYWHEEL[b.id];
  const e: EnginePreset = { ...b, ...(h && { valvetrainType: h[0], timingDrive: h[1], cam: h[2] }), ...(w && { flywheel: { kg: w[0], rMm: w[1] } }) };
  if (ERAS[e.id]) { const all = [e, ...ERAS[e.id].map(p => ({ ...e, ...p }))]; for (const x of all) x.eras = all; }
  return e;
});
