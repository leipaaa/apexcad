import {
  siAudi, siBmw, siBugatti, siChevrolet, siFerrari, siFord, siHonda, siLamborghini, siMazda, siNissan, siPorsche, siRollsroyce, siSubaru, siTesla, siToyota, siYamahamotorcorporation,
} from 'simple-icons';
import type { EnginePreset } from '../types/engine';

interface Mark { title: string; path: string; hex: string }
// Makes that simple-icons does not carry get a plain geometric badge drawn here; these are not the companies' own marks.
const badge = (title: string, hex: string, path: string): Mark => ({ title, hex, path });
const HARLEY = badge('Harley-Davidson', 'E66A1F', 'M4 3l8-2 8 2v4.5h3v7h-3.4C18.2 18.6 15.6 21.4 12 23c-3.600-1.600-6.200-4.400-7.600-8.500H1v-7h3zm2 1.600v2.900h12V4.600l-6-1.500zM3 9.500v3h18v-3zm3.600 5c1.100 2.700 2.900 4.800 5.400 6.200 2.500-1.400 4.300-3.500 5.400-6.200z');
const DODGE = badge('Dodge', 'D5202B', 'M8.500 3h5L7 21H2zM17 3h5l-6.500 18h-5z');
const CUMMINS = badge('Cummins', 'DA291C', 'M12 1a11 11 0 1 0 8.900 17.500l-3.300-2.400A7 7 0 1 1 17.600 7.900l3.300-2.400A11 11 0 0 0 12 1zm-1 8h12v2H11zm0 4h12v2H11z');
const COSWORTH = badge('Cosworth', '9AA0A6', 'M7 2h10l5 10-5 10H7L2 12zm1.200 2L4.200 12l4 8h7.600l2-4h-3l-.9 1.700h-3.800L7.300 12l2.800-5.700h3.800l.9 1.700h3l-2-4z');

// a chain link with its cutter, and an O.S. oval: drawn here, not the makers' marks
const STIHL = badge('Stihl', 'F37A1F', 'M2 8.500h20v7H2zm1.400 1.400v4.200h17.200V9.900zM5 11h3.200v2H5zm5.400 0h3.200v2h-3.200zm5.400 0H19v2h-3.200zM4 4l5.500 3H4zm8 0l5.500 3H12zm-8 13h5.500L4 20zm8 0h5.500L12 20z');
const OS = badge('O.S. Engines', '2F6FD0', 'M12 4C5.500 4 1 7.400 1 12s4.500 8 11 8 11-3.400 11-8-4.500-8-11-8zm0 1.600c5.600 0 9.300 2.800 9.300 6.400s-3.700 6.400-9.300 6.400S2.700 15.600 2.700 12 6.400 5.600 12 5.600zM8 8.400c-2 0-3.400 1.500-3.400 3.600S6 15.600 8 15.600s3.400-1.500 3.400-3.600S10 8.400 8 8.400zm0 1.700c.9 0 1.500.7 1.500 1.900S8.900 13.900 8 13.900 6.500 13.200 6.500 12 7.100 10.100 8 10.100zm8.300-1.700c-1.900 0-3.100.9-3.100 2.300 0 2.900 4 1.800 4 2.900 0 .4-.4.6-1.100.6-.8 0-1.700-.3-2.500-.9l-.9 1.400c.9.700 2.100 1.100 3.400 1.100 1.900 0 3.200-.9 3.200-2.400 0-2.800-4-1.900-4-2.800 0-.3.300-.5 1-.5.7 0 1.400.200 2.100.7l.8-1.500c-.8-.6-1.800-.9-2.900-.9z');

const BRAND: Record<string, Mark> = {
  gcv160: siHonda, yz250: siYamahamotorcorporation, m8114: HARLEY, g16e: siToyota, r1cp4: siYamahamotorcorporation, k20c1: siHonda, '3sge': siToyota,
  '13brew': siMazda, ej257: siSubaru, ea855: siAudi, '2jz': siToyota, rb26: siNissan, cummins67: CUMMINS, '9a1': siPorsche, vr38: siNissan, '4grfse': siToyota, ls3: siChevrolet,
  f136: siFerrari, voodoo: siFord, huracan: siLamborghini, f140ga: siFerrari, w16: siBugatti, tesla3d7: siTesla, i4m50: siBmw, taycan: siPorsche,
  s58: siBmw, s85: siBmw, hellcat: DODGE, r26b: siMazda, dfv: COSWORTH, trentxwb: siRollsroyce, ms500i: STIHL, b2104: OS, p912: siPorsche,
};

/** Maker's emblem in silver with a hint of the brand colour. */
export default function BrandLogo({ engine, size = 22 }: { engine: EnginePreset; size?: number }) {
  const m = BRAND[engine.id];
  if (!m) return null;
  return (
    <svg className="brand" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={m.title} style={{ '--brand': `#${m.hex}` } as React.CSSProperties}>
      <path fillRule="evenodd" d={m.path} />
    </svg>
  );
}
