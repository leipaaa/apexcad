import type { CamSet } from '../sim/valvetrain.ts';

export type Layout = 'I' | 'F' | 'V' | 'W' | 'E' | 'R' | 'T';
export type Valvetrain = 'OHV' | 'OHC' | 'DOHC';
export type InductionKind = 'NA' | 'turbo' | 'twin-turbo' | 'quad-turbo' | 'roots-sc' | 'twin-screw-sc' | 'centrifugal-sc';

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
  /** Set where the family is not plain from the other fields; four-strokes and rotaries leave it out. */
  architecture?: 'ev-eesm' | 'ev-2speed' | 'piston-2stroke' | 'turbofan-3spool';
  /** Three-shaft turbofan: the piston fields are then unused (cylinders = 0). */
  jet?: JetSpec;
  /** Glow plug instead of a spark: runs on nitro fuel, the platinum coil lights the methanol. */
  glow?: true;
  /** How it is started; the first is the default, more than one gives a choice. Default: an electric starter on the ring gear. */
  starters?: StarterKind[];
  /** Cranking speed the starter reaches, rpm; default by size and layout (sim/starter.ts). */
  crankRpm?: number;
  /** Flywheel with its clutch (or blade, or converter): mass and radius of its rim. Calibrated so the free-rev time matches the real engine. */
  flywheel?: { kg: number; rMm: number };
  plugsPerCyl?: 1 | 2;
  drySump?: boolean;
  /** Where a gear-driven valvetrain sits: the front of the block, or a gear in the middle of the crank. */
  driveAt?: 'centre';
  /** Same engine in other states of tune (this one included); eraLabel names each on the switch. */
  eras?: EnginePreset[]; eraLabel?: string;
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
  grip?: number;      // hardest launch the driven tyres allow, m/s² (default 7.5: rear drive on road tyres)
  shiftS?: number;    // shift time: ~0.12 s DCT / sequential, ~0.26 s manual
}

/** Wankel geometry: the housing is the epitrochoid traced by the rotor apex. */
export interface RotarySpec {
  genRadiusMm: number;   // R, rotor centre to apex
  eccMm: number;         // e, eccentric shaft throw
  widthMm: number;       // rotor / housing width
  phases?: number[];     // shaft angle (0..360) at which each rotor fires; default evenly spaced in rotor order
  plugs?: 2 | 3;         // spark plugs per rotor (default 2)
  peripheral?: boolean;  // intake through the rotor housing instead of the side plates
  trumpets?: boolean;    // telescopic intake that shortens with rpm
}

/** One axle's drive unit in a two-motor car. */
export interface AxleUnit { kw: number; nm: number; ratio: number; stackMm: number }

export interface MotorSpec {
  type: string;              // machine type as the manufacturer describes it
  poles: number;             // rotor magnetic poles (pole pairs = poles / 2)
  slots: number;             // stator slots
  rotor?: 'ipm' | 'eesm';    // buried magnets (default) or a wound rotor fed through slip rings
  gearRatio: number;         // reduction to the wheels (top gear of a 2-speed)
  gears?: number[];          // overall ratios of a multi-speed rear axle, 1st first
  normalKw?: number;         // system power without Launch Control overboost
  holdPower?: boolean;       // keeps full power to the top of the rev range (oil-cooled hairpin / separately excited)
  soundModes?: boolean;      // Comfort / Sport / Eco Pro cabin sound switch
  rear?: AxleUnit; front?: AxleUnit;
  maxRpm: number;
  volts: number;             // nominal pack voltage
  wheelRadiusM: number; vehicleKg: number; cd: number; frontalM2: number;
}

export type StarterKind = 'electric-bendix' | 'recoil-pull' | 'bump-box' | 'pull-start' | 'air-turbine' | 'none';

export interface JetSpec {
  fanMm: number; blades: number; lengthMm: number; dryKg: number;
  bpr: number; opr: number; airKgS: number; nozzles: number;
  stages: { ipc: number; hpc: number; hpt: number; ipt: number; lpt: number };
  /** Shaft speeds that read 100 %, rpm. */
  n100: [number, number, number];
  /** Shaft speeds at ground idle, max continuous and take-off, % of n100. */
  idle: [number, number, number]; mct: [number, number, number]; toga: [number, number, number];
  thrustKn: number; mctKn: number;
  tgt: { start: number; mct: number; toga: number; over: number };
  fuelKgS: number;            // fuel flow at take-off thrust
}

/** Live turbofan state (sim/turbofan.ts). Speeds in % of the 100 % rpm. */
export interface JetState {
  n1: number; n2: number; n3: number;
  a1: number; a2: number; a3: number;      // shaft angles, degrees (LP and IP counter-clockwise from the rear, HP clockwise)
  tgt: number; ff: number; thrustKn: number;
  phase: 'off' | 'start' | 'run';
  sav: boolean; ign: boolean; lit: number; avail: boolean;   // start air valve, igniters, 0..1 flame, ground idle reached
  duct: number;                            // start air pressure, psi
  ats: number;                             // 0..1 air turbine starter speed
  peakTgt: number;                         // hottest TGT of the last start
}

/** Exterior finish, matched to photos of the production engine. Colours are hex strings. */
export interface EngineLook {
  block: string;             // block / head casting
  cover: string;             // cam (valve) covers
  finish: 'crinkle' | 'satin' | 'gloss';
  strip?: string;            // centre plug-cover strip (DOHC) colour
  plenum: string;            // intake manifold / plenum
  coils: 'strip' | 'side' | 'none';
  /** Plug leads run from one coil box or from distributors instead of a coil on every plug. `leads` = their colour (also on 'side' coils with short leads), `cap` = the distributor's. */
  spark?: 'coil' | 'distributor'; leads?: string; cap?: string;
  /** Plate over the coils ('cover' = painted like the cam covers, else its colour), and the round timer cover of a big twin in place of a damper. */
  lid?: string; timer?: true;
  tmic?: boolean;            // top-mount intercooler on top of the engine (Subaru STI)
  /** Intake type: common plenum (default), open trumpets, trumpets under an airbox, plenum with a water-to-air charge cooler. */
  intake?: 'plenum' | 'itb' | 'itb-box' | 'cac';
  carbon?: boolean;          // plenum / airbox in carbon fibre
  finned?: boolean;          // air-cooled barrels
  fan?: boolean;             // horizontal cooling fan on top (Porsche 917)
  race?: boolean;            // no road-car accessory drive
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
  // charge, load and rev diagnostics (sim/physics.ts)
  pedal: number;        // 0..1 where the foot (or slider) is; throttle follows it at the speed a butterfly can move
  air: number;          // 0..1 cylinder charge behind the plenum lag, 1 = all the air the engine can breathe at this rpm
  shutT: number;        // seconds since the throttle closed
  overrun: boolean;     // deceleration fuel cut
  puddle: number;       // fuel film in the ports / crankcase, follows the throttle late
  cutAt: number;        // rpm at which the limiter lets the spark back in, different every time
  acc: number;          // time left over from the last frame's fixed steps
  alpha: number;        // angular acceleration, rad/s²
  revT: number; freeRev: number;              // running and last idle → redline time, s
  // starter hardware (sim/starter.ts)
  starterT: number;     // seconds since the starter was asked for
  pinion: number;       // 0..1 Bendix pinion travel, or starter-box wheel height
  cord: number;         // 0..1 how far the recoil cord is out
  tugs: number;         // pulls still to come
  yanks: number;        // pulls so far without a start
  startEvt: number;     // incremented when a starter engages, a cord is pulled or a contactor closes
  jet?: JetState;
  bovEvent: number;     // incremented when blow-off fires
  prevThrottle: number;
  gear: number;         // 0 = neutral (engine on the stand), 1… = in the car
  speedMs: number;      // road speed
  shiftT: number;       // seconds left in the current shift (clutch out, fuel cut)
  shiftPop: number;     // incremented on an upshift out of a pull (bang in the exhaust)
  loadT: number;        // seconds of unbroken pull so far: throttle open above the pop speed
  popT: number;         // seconds left in which unburnt fuel can still light, refilled by a pull; 0 = no pops at all
  clutchT: number;      // seconds left in a clutch kick
  brake: boolean;
  launch: boolean;      // 2-step holding the launch rpm right now
  sprintT: number;      // seconds since the sprint timer started, −1 = not running
  t100: number; t200: number; // 0–100 / 0–200 km/h results, 0 = not reached
  // fuel / ECU
  exc: number;          // rotor excitation of a wound-rotor motor, 0..1
  evLock: number;       // 2-speed EV planetary: 0 = 1st (carrier held), 1 = 2nd (set locked)
  lambda: number; knock: number; knockMargin: number; fuelGs: number; fuelLh: number; duty: number; sparkBtdc: number;
  // thermals
  headerC: number; chargeC: number; flame: number; soot: number;
  oilC: number; oilBar: number;               // sump temperature and gallery pressure
  warming: boolean;                           // Warm up button: temperatures racing up
  vapor: number;                              // 0..1 condensation at the tailpipe of a cold engine
  // starting and stopping (sim/cranking.ts)
  starter: boolean; crankT: number;           // starter engaged, seconds until the engine catches
  runT: number;                               // seconds since it caught
  restart: boolean;                           // cold start asked for: crank again once the engine stands still
  w: number;                                  // signed crank speed (rad/s) while the angle-resolved model runs; rpm is its size
  seal: number;                               // 0..1 charge still trapped in the cylinders at standstill
  reactNm: number;                            // gas + starter torque the mounts have to hold while cranking
  mapBar: number;                             // manifold pressure, gauge: vacuum < 0 < boost
  burn: number;                               // strength of this 720° cycle's combustion, 1 = nominal (rough cams vary it)
  // valvetrain (sim/valvetrain.ts): current lobes, phaser positions, total cam advance, VTEC pin travel per cylinder,
  // tightest piston-to-valve clearance through overlap
  cams?: CamSet; vvtIn: number; vvtEx: number; inAdv: number; exAdv: number; pins: number[]; clearIn: number; clearEx: number;
  clearKey?: number; clearSet?: CamSet; clearVtec?: boolean;
}

export type SimMode = 'free' | 'dyno' | 'road';
export type FuelId = 'regular' | 'premium' | 'e85' | 'race' | 'diesel' | 'nitro20' | 'nitro25' | 'nitro30';
export type BoxId = 'factory' | 'hothatch' | 'gt' | 'superbike' | 'diesel' | 'ev' | 'mower' | 'custom';

/** Everything the user tunes outside the engine itself: test mode, gearbox, ECU, exhaust. */
export interface Tune {
  mode: SimMode;
  box: BoxId; custom: Gearbox;
  autoShift: boolean; launchOn: boolean; launchRpm: number; dynoRpm: number;
  fuel: FuelId; lambda: number; timing: number;
  evSound: 0 | 1 | 2;          // Comfort / Sport / Eco Pro
  exhaustMode: 0 | 1 | 2; uel: boolean; flutter: boolean;
  cam: CamLab;
  starter: StarterKind;
  flywheel: number;            // flywheel weight, 1 = standard
}

export interface ViewOptions {
  mode: 'xray' | 'open' | 'solid' | 'wire';
  gas: boolean;
  fluids: boolean;
  valvetrain: boolean;
  piping: boolean;
  /** Harnesses, plug leads, rubber and braided hoses. */
  wiring: boolean;
  stand: boolean;
  mountFlex: boolean;
  bloom: boolean;
  /** Casting opacity 0 (invisible) .. 1 (solid) in the X-ray view. */
  block: number;
}
