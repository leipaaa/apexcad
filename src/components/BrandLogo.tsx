import {
  siAudi, siBmw, siBugatti, siChevrolet, siFerrari, siFord, siHonda, siLamborghini, siMazda, siNissan, siPorsche, siSubaru, siTesla, siToyota, siYamahamotorcorporation,
} from 'simple-icons';
import type { EnginePreset } from '../types/engine';

interface Mark { title: string; path: string; hex: string }
// Makes that simple-icons does not carry get a plain geometric badge drawn here; these are not the companies' own marks.
const badge = (title: string, hex: string, path: string): Mark => ({ title, hex, path });
const HARLEY = badge('Harley-Davidson', 'E66A1F', 'M4 3l8-2 8 2v4.5h3v7h-3.4C18.2 18.6 15.6 21.4 12 23c-3.600-1.600-6.200-4.400-7.600-8.500H1v-7h3zm2 1.600v2.900h12V4.600l-6-1.500zM3 9.500v3h18v-3zm3.600 5c1.100 2.700 2.900 4.800 5.400 6.200 2.500-1.400 4.300-3.500 5.400-6.200z');
const DODGE = badge('Dodge', 'D5202B', 'M8.500 3h5L7 21H2zM17 3h5l-6.500 18h-5z');
const CUMMINS = badge('Cummins', 'DA291C', 'M12 1a11 11 0 1 0 8.900 17.500l-3.300-2.400A7 7 0 1 1 17.600 7.900l3.300-2.400A11 11 0 0 0 12 1zm-1 8h12v2H11zm0 4h12v2H11z');
const COSWORTH = badge('Cosworth', '9AA0A6', 'M7 2h10l5 10-5 10H7L2 12zm1.200 2L4.200 12l4 8h7.600l2-4h-3l-.9 1.700h-3.800L7.300 12l2.800-5.700h3.800l.9 1.700h3l-2-4z');

const BRAND: Record<string, Mark> = {
  gcv160: siHonda, yz250: siYamahamotorcorporation, m8114: HARLEY, g16e: siToyota, r1cp4: siYamahamotorcorporation, k20c1: siHonda, '3sge': siToyota,
  '13brew': siMazda, ej257: siSubaru, ea855: siAudi, '2jz': siToyota, rb26: siNissan, cummins67: CUMMINS, '9a1': siPorsche, vr38: siNissan, ls3: siChevrolet,
  f136: siFerrari, voodoo: siFord, huracan: siLamborghini, f140ga: siFerrari, w16: siBugatti, tesla3d7: siTesla, i4m50: siBmw, taycan: siPorsche,
  s58: siBmw, s85: siBmw, hellcat: DODGE, r26b: siMazda, dfv: COSWORTH, p912: siPorsche,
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
