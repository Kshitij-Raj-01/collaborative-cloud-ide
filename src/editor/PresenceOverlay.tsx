import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Participant } from '../collaboration/session';
import { measurePresence, type PresenceGeometry } from './presence-layout';

type Props = { textarea: RefObject<HTMLTextAreaElement | null>; text: string; participants: Participant[]; enabled: boolean };

export function PresenceOverlay({ textarea, text, participants, enabled }: Props) {
  const mirror = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<PresenceGeometry[]>([]);
  const latest = useRef({ text, participants, enabled });
  latest.current = { text, participants, enabled };
  const refresh = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input || !mirror.current || !layer.current) return;
    let frame = 0;
    let disposed = false;
    const paint = () => {
      frame = 0;
      if (disposed || !mirror.current || !layer.current) return;
      const current = latest.current;
      // Cover only the textarea content viewport, never its native scrollbars.
      layer.current.style.width = `${input.clientWidth}px`;
      layer.current.style.height = `${input.clientHeight}px`;
      setGeometry(current.enabled ? measurePresence(input, mirror.current, current.text, current.participants) : []);
    };
    const schedule = () => { if (!disposed && !frame) frame = requestAnimationFrame(paint); };
    refresh.current = schedule;
    const resize = new ResizeObserver(schedule);
    resize.observe(input);
    input.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.fonts.addEventListener('loadingdone', schedule);
    void document.fonts.ready.then(schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      input.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.fonts.removeEventListener('loadingdone', schedule);
      refresh.current = () => {};
    };
  }, [textarea]);

  useLayoutEffect(() => { refresh.current(); }, [text, participants, enabled]);

  return <>
    <div className="editor-measure" ref={mirror} aria-hidden="true" />
    <div className="presence-overlay" ref={layer} aria-hidden="true" data-testid="presence-overlay">
      {enabled && geometry.map(person => <div key={person.id} className={`remote-presence presence-color-${person.color}`} data-peer-id={person.id}>
        {person.ranges.map((box, index) => <span className="remote-selection" data-testid="remote-selection" key={index} style={box} />)}
        {person.caret && <span className="remote-caret" data-testid="remote-caret" style={person.caret}>
          <span className="remote-name">{person.name}</span>
        </span>}
      </div>)}
    </div>
  </>;
}
