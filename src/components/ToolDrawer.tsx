import { useEffect, useRef, type ReactNode } from 'react';
import { IconClose } from './icons';

interface Props { label: string; title: string; open: boolean; setOpen(v: boolean): void; active?: boolean; children: ReactNode }

/** Button with a drawer under it. No scrim: the 3D view and the dyno stay visible and usable while it is open. */
export default function ToolDrawer({ label, title, open, setOpen, active, children }: Props) {
  const btn = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) box.current?.focus({ preventScroll: true }); }, [open]);
  const close = () => { setOpen(false); btn.current?.focus(); };
  return (
    <div className="selector tool" onKeyDown={ev => { if (ev.key === 'Escape' && open) close(); }}>
      <button ref={btn} className={`btn ${open || active ? 'on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div ref={box} className="drawer" role="dialog" aria-label={title} tabIndex={-1}>
          <div className="drawer-h"><h2>{title}</h2><button className="btn icon-only ghost" onClick={close} aria-label="Close"><IconClose /></button></div>
          {children}
        </div>
      )}
    </div>
  );
}
