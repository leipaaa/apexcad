// One stroke family (1.75px, round caps, 20px box) for every control icon.
const P = { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export const IconPlay = () => <svg {...P}><path d="M6.5 4.5v11l9-5.5z" /></svg>;
export const IconPause = () => <svg {...P}><path d="M7 4.5v11M13 4.5v11" /></svg>;
export const IconStepFwd = () => <svg {...P}><path d="M5 5l7 5-7 5zM15 5v10" /></svg>;
export const IconStepBack = () => <svg {...P}><path d="M15 5l-7 5 7 5zM5 5v10" /></svg>;
export const IconSoundOn = () => <svg {...P}><path d="M3.5 8v4h3l4 3.5v-11l-4 3.5zM13.5 7.5a3.5 3.5 0 010 5M15.5 5a7 7 0 010 10" /></svg>;
export const IconSoundOff = () => <svg {...P}><path d="M3.5 8v4h3l4 3.5v-11l-4 3.5zM13.5 8l4 4M17.5 8l-4 4" /></svg>;
export const IconExpand = () => <svg {...P}><path d="M4 7.5V4h3.5M12.5 4H16v3.5M16 12.5V16h-3.5M7.5 16H4v-3.5" /></svg>;
export const IconShrink = () => <svg {...P}><path d="M7.5 4v3.5H4M16 7.5h-3.5V4M12.5 16v-3.5H16M4 12.5h3.5V16" /></svg>;
export const IconPower = () => <svg {...P}><path d="M10 3v7M6 5.5a6 6 0 108 0" /></svg>;
export const IconChevron = () => <svg {...P} width={14} height={14}><path d="M5 8l5 5 5-5" /></svg>;
export const IconClose = () => <svg {...P} width={14} height={14}><path d="M5 5l10 10M15 5L5 15" /></svg>;
