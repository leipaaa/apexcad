import type { CamSet } from '../sim/valvetrain.ts';

export type Layout = 'I' | 'F' | 'V' | 'W' | 'E' | 'R';
export type Valvetrain = 'OHV' | 'OHC' | 'DOHC';
export type InductionKind = 'NA' | 'turbo' | 'twin-turbo' | 'quad-turbo' | 'roots-sc' | 'centrifugal-sc';

export interface EnginePreset {
  id: string;
  name: string;
  car: string;
  layout: Layout;
  configLabel: string;          // e.g. "Inline-4", "90° V8 cross-plane"
  cylinders: number;
  displacementCc: number;
  boreMm: number;
  strokeMm: number;
  rodMm: number;                // centre-to-centre conrod length
  compression: number;
  valvetrain: Valvetrain;
  valvesPerCyl: 0 | 2 | 4;
  valvetrainLabel: string;
  /** Head hardware, timing drive and cam card; absent on engines without poppet valves. */
  valvetrainType?: ValvetrainType;
  timingDrive?: TimingDrive;
  cam?: CamCard;
  stockInduction: InductionKind;
  stockBoostBar: number;        // peak gauge boost of the stock induction (0 for NA)
  inductionLabel: string;
  firingOrder: number[];        // 1-based cylinder numbers
  firingIntervals?: number[];   // crank degrees between successive firings (sums to 720); default even
  /** bank angle (deg from vertical, + = right when looking from the timing end) of each cylinder, index = cyl-1 */
  bankOf: number[];
  /** row index along the crank (0 = timing end) of each cylinder; fractional allowed for VR stagger */
  rowOf: number[];
  numberingNote: string;
  peakHp: number; peakHpRpm: number;
  peakNm: number; peakNmRpm: [number, number];
  redline: number;
  idle: number;
  vtec?: boolean;
  /** Published torque curve shape: (rpm, fraction of peak torque) knots outside the peak band. */
  torqueShape?: [number, number][];
  sound: SoundProfile;
  look: EngineLook;
  /** Present for electric motors: the piston fields are then unused (cylinders = 0). */
  electric?: MotorSpec;
  /** The car's gearbox and body; presets without one use a generic 6-speed (sim/physics.ts → gearboxOf). */
  gearbox?: Gearbox;
  /** Wankel: rotors replace the pistons (cylinders = rotor count; bore/stroke unused). */
  rotary?: RotarySpec;
  verticalShaft?: boolean;
  /** Compression ignition: no spark plug, torque follows injected fuel; default fuel is diesel. */
  diesel?: boolean;
  /** Two-stroke: every cylinder fires once per crank revolution (ports, no valves). */
  twoStroke?: boolean;
  /** Expansion-chamber tuned rpm (2-stroke "pipe hit"). */
  pipeRpm?: number;
  fuelSystem?: FuelSystem;
  /** Engine-mount shake from unbalanced inertia, 0 (silky I6 / V12) .. 1 (single cylinder). */
  shake?: number;
}

export type ValvetrainType = 'dohc-finger-follower' | 'dohc-bucket' | 'ohv-pushrod' | 'sohc-rocker' | 'dohc-vtec-exhaust';
export type TimingDrive = 'chain-front' | 'chain-rear' | 'gear-drive' | 'belt-front';

/** Factory camshaft and valves. Durations are crank degrees at 0.050" (1.27 mm) valve lift, cams at their parked position. */
export interface CamCard {
  inLift: number; exLift: number;      // valve lift, mm
  inDur: number; exDur: number;
  icl: number; ecl: number;            // lobe centrelines: intake ° ATDC, exhaust ° BTDC of the overlap TDC
  valveIn: number; valveEx: number;    // head diameters, mm
  angleIn: number; angleEx: number;    // valve inclination from the bore axis, °
  vvtIn?: number;                      // intake phaser authority, ° crank of advance from park
  vvtEx?: number;                      // exhaust phaser authority, ° crank of retard from park
  vtec?: { lift: number; dur: number }; // high-lift exhaust lobe
  est?: boolean;                       // the maker publishes no cam card: representative figures
}
/** Valve Timing Lab overrides on top of the factory cam. Phase + = advance (events happen earlier). */
export interface CamLab { inPhase: number; exPhase: number; inDur: number; exDur: number; lift: number }

export type FuelSystem = 'carb' | 'port' | 'direct' | 'dual';

/** Exhaust voice. Pipe lengths set resonance, headerMs (per cylinder) spreads pulse arrival = unequal-header rumble. */
export interface SoundProfile {
  pipeMs: [number, number];  // per bank: round-trip time of the exhaust pipe resonance
  muffler: number;           // low-pass cut-off, Hz: low = muffled, high = open/screaming
  rasp: number;              // 0..1 high-frequency edge
  body: number;              // block resonance, Hz
  lump: number;              // 0..1 cylinder-to-cylinder pulse variation
  headerMs?: number[];       // extra delay per cylinder (unequal-length headers)
  formants: [number, number]; // exhaust-system resonances, Hz: the engine's "vowel"
  sharp: number;             // 0..1 pulse edge: 0 soft thump (turbine, long headers) .. 1 knife-edge (high CR, short headers)
  drive: number;             // 0..1 saturation: gravel / rasp in the tone itself
  intake: number;            // 0..1 induction howl (airbox / ITB resonance)
  skew: number;              // 0..1 how differently the two banks' pipes sound (cross-plane / odd-fire burble)
  whistle: number;           // 0..1 turbo whistle + whoosh level
  crackle: number;           // 0..1 overrun pops and bangs
  lope: number;              // 0..1 lumpy idle from cam overlap
  level?: number;            // output trim so quiet (heavily muffled) engines match the others
}

/** Electric drive unit. Vehicle fields reflect the car's mass and drag onto the motor shaft, so it pulls like the car. */
/** Manual gearbox plus the car it drives, so a gear can load the engine like the road does. */
export interface Gearbox {
  label: string;
  ratios: number[];   // 1st … top
  final: number;      // final drive
  tyreM: number;      // rolling radius, m
  kg: number; cd: number; area: number;
  crr?: number;       // rolling resistance coefficient (default 0.012)
  eta?: number;       // driveline efficiency (default 0.9)
  shiftS?: number;    // shift time: ~0.12 s DCT / sequential, ~0.26 s manual
}

/** Wankel geometry: the housing is the epitrochoid traced by the rotor apex. */
export interface RotarySpec {
  genRadiusMm: number;   // R, rotor centre to apex
  eccMm: number;         // e, eccentric shaft throw
  widthMm: number;       // rotor / housing width
}

export interface MotorSpec {
  type: string;              // machine type as the manufacturer describes it
  poles: number;             // rotor magnetic poles (pole pairs = poles / 2)
  slots: number;             // stator slots
  gearRatio: number;         // single-speed reduction to the wheels
  maxRpm: number;
  volts: number;             // nominal pack voltage
  wheelRadiusM: number; vehicleKg: number; cd: number; frontalM2: number;
}

/** Exterior finish, matched to photos of the production engine. Colours are hex strings. */
export interface EngineLook {
  block: string;             // block / head casting
  cover: string;             // cam (valve) covers
  finish: 'crinkle' | 'satin' | 'gloss';
  strip?: string;            // centre plug-cover strip (DOHC) colour
  plenum: string;            // intake manifold / plenum
  coils: 'strip' | 'side' | 'none';
  tmic?: boolean;            // top-mount intercooler on top of the engine (Subaru STI)
}

export interface CylinderGeom {
  index: number;        // 0-based
  number: number;       // 1-based label
  bankDeg: number;
  row: number;
  firingDeg: number;    // crank angle (0..720) at which this cylinder reaches compression TDC
  pinDeg: number;       // crankpin angle at θ = 0, derived so geometry matches firing schedule
  twoStroke?: boolean;
}

export interface InductionConfig {
  kind: InductionKind;
  boostBar: number;     // target peak gauge boost
}

export interface SimState {
  theta: number;        // master crank angle, degrees, [0, 720)
  rpm: number;
  throttle: number;     // 0..1 pedal
  running: boolean;
  timeScale: number;    // 1 = realtime
  paused: boolean;
  boostBar: number;     // live boost
  limiter: boolean;     // fuel cut active this frame
  vtec: boolean;
  torqueNm: number;
  powerHp: number;
  activeCyl: number;    // 0-based, shown in cutaway
  lastFired: number;    // 0-based
  coolantC: number;
  egtC: number;
  bovEvent: number;     // incremented when blow-off fires
  prevThrottle: number;
  gear: number;         // 0 = neutral (engine on the stand), 1… = in the car
  speedMs: number;      // road speed
  shiftT: number;       // seconds left in the current shift (clutch out, fuel cut)
  shiftPop: number;     // incremented on each upshift (bang in the exhaust)
  clutchT: number;      // seconds left in a clutch kick
  brake: boolean;
  launch: boolean;      // 2-step holding the launch rpm right now
  sprintT: number;      // seconds since the sprint timer started, −1 = not running
  t100: number; t200: number; // 0–100 / 0–200 km/h results, 0 = not reached
  // fuel / ECU
  lambda: number; knock: number; knockMargin: number; fuelGs: number; fuelLh: number; duty: number; sparkBtdc: number;
  // thermals
  headerC: number; chargeC: number; flame: number; soot: number;
  // valvetrain (sim/valvetrain.ts): current lobes, phaser positions, total cam advance, VTEC pin travel per cylinder,
  // tightest piston-to-valve clearance through overlap
  cams?: CamSet; vvtIn: number; vvtEx: number; inAdv: number; exAdv: number; pins: number[]; clearIn: number; clearEx: number;
  clearKey?: number; clearSet?: CamSet; clearVtec?: boolean;
}

export type SimMode = 'free' | 'dyno' | 'road';
export type FuelId = 'regular' | 'premium' | 'e85' | 'race' | 'diesel';
export type BoxId = 'factory' | 'hothatch' | 'gt' | 'superbike' | 'diesel' | 'ev' | 'mower' | 'custom';

/** Everything the user tunes outside the engine itself: test mode, gearbox, ECU, exhaust. */
export interface Tune {
  mode: SimMode;
  box: BoxId; custom: Gearbox;
  autoShift: boolean; launchOn: boolean; launchRpm: number; dynoRpm: number;
  fuel: FuelId; lambda: number; timing: number;
  exhaustMode: 0 | 1 | 2; uel: boolean; flutter: boolean;
  cam: CamLab;
}

export interface ViewOptions {
  mode: 'xray' | 'open' | 'solid' | 'wire';
  gas: boolean;
  fluids: boolean;
  valvetrain: boolean;
  piping: boolean;
  stand: boolean;
  mountFlex: boolean;
}
