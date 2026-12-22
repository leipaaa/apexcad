import { useEffect, useRef, useState } from 'react';
import { encodeBuild, type Build } from '../sim/shareBuild';

// shortcut: a page framed by claude.ai cannot read its own public address, so it is written here; update it if the artifact moves
const PUBLIC_URL = 'https://claude.ai/artifact/1iBYZMr8w2GuacVu1k6VVN';

/** Copies a link that restores this build; shows the link to copy by hand when the clipboard is refused. */
export default function CopyBuildLink({ engine, induction, tune }: Build) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  const field = useRef<HTMLInputElement>(null);
  const url = (self === top ? location.href.split('#')[0] : PUBLIC_URL) + encodeBuild({ engine, induction, tune });
  // the message is about the link that was copied, so it goes when the build changes
  useEffect(() => setState('idle'), [url]);
  useEffect(() => {
    if (state === 'refused') { field.current?.focus(); field.current?.select(); }
    if (state !== 'copied') return;
    const t = setTimeout(() => setState('idle'), 4000);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    setState('idle');   // so a second copy is announced again
    try { await navigator.clipboard.writeText(url); setState('copied'); } catch { setState('refused'); }
  };
  return (
    <div className="selector build-link">
      <button className="btn" onClick={copy}>Copy Build Link</button>
      <span className="build-msg" role="status">{state === 'copied' ? 'Link copied' : state === 'refused' ? 'Clipboard blocked. Copy the link below.' : ''}</span>
      {state === 'refused' && <input ref={field} className="build-url num" readOnly value={url} aria-label="Build link" onFocus={ev => ev.currentTarget.select()} onBlur={() => setState('idle')} />}
    </div>
  );
}
