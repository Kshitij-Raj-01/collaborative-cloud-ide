import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { syntaxTokens, type SyntaxLanguage } from './syntax';

export function SyntaxLayer({ textarea, text, language, enabled }: { textarea: RefObject<HTMLTextAreaElement | null>; text: string; language: SyntaxLanguage | null; enabled: boolean }) {
  const layer = useRef<HTMLDivElement>(null); const content = useRef<HTMLPreElement>(null); const refresh = useRef<() => void>(() => {});
  const tokens = useMemo(() => enabled && language ? syntaxTokens(text, language) : [], [text, language, enabled]);
  useLayoutEffect(() => {
    const input = textarea.current; const viewport = layer.current; const pre = content.current; if (!input || !viewport || !pre) return;
    const scroll = () => { viewport.style.width = `${input.clientWidth}px`; viewport.style.height = `${input.clientHeight}px`; pre.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`; };
    const paint = () => {
      const style = getComputedStyle(input);
      for (const property of ['font', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-kerning', 'font-feature-settings', 'font-variation-settings', 'line-height', 'letter-spacing', 'word-spacing', 'tab-size', 'text-indent', 'text-transform', 'text-align', 'direction', 'unicode-bidi', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left']) pre.style.setProperty(property, style.getPropertyValue(property));
      scroll();
    };
    refresh.current = paint; const resize = new ResizeObserver(paint); resize.observe(input); input.addEventListener('scroll', scroll, { passive: true }); window.addEventListener('resize', paint); document.fonts.addEventListener('loadingdone', paint);
    let disposed = false; void document.fonts.ready.then(() => { if (!disposed) paint(); }); paint();
    return () => { disposed = true; resize.disconnect(); input.removeEventListener('scroll', scroll); window.removeEventListener('resize', paint); document.fonts.removeEventListener('loadingdone', paint); refresh.current = () => {}; };
  }, [textarea]);
  useLayoutEffect(() => { refresh.current(); }, [text, language, enabled]);
  return <div ref={layer} className="syntax-layer" hidden={!enabled || !language} aria-hidden="true" data-testid="syntax-layer"><pre ref={content} className="syntax-content">{tokens.map(token => <span key={token.start} className={`syntax-${token.kind}`}>{text.slice(token.start, token.end)}</span>)}</pre></div>;
}
