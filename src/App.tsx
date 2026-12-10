import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, Code2, Download, FileCode2, Keyboard, PanelLeftClose, PanelLeftOpen, Redo2, Save, Search, Undo2, X } from 'lucide-react';
import * as Y from 'yjs';
import { PresenceOverlay } from './editor/PresenceOverlay';
import { presenceColor } from './editor/presence-layout';
import { CompositionDraft } from './editor/composition';
import { CollaborationSession, ROOM_PATTERN, type ConnectionState, type Participant } from './collaboration/session';
import { EditorDocument, MAX_BYTES, type AnchoredSelection, type Selection } from './editor/document';
import { documentName, languageFor, type Entry } from './workspace/files';
import { lineCommentPrefix, toggleLineComments } from './editor/line-comments';
import { validateJson, type JsonValidation } from './editor/json-validation';
import { matchingBracket, bracketContents, expandBracketSelection } from './editor/matching-bracket';
import { wrapSelection, type WrapPair } from './editor/wrap-selection';
import {AutoPairTracker,canAutoPair} from './editor/auto-pair';
import { formatJson } from './editor/format-json';
import { trimTrailingWhitespace } from './editor/trim-whitespace';
import { duplicateLines } from './editor/duplicate-lines';
import { CommandPalette } from './editor/CommandPalette';
import type { EditorAction } from './editor/palette';
import { extensionActions, ENABLED_EXTENSIONS_KEY, loadEnabledExtensions } from './extensions/api';
import { bundledExtensions } from './extensions/bundled';
import { ExtensionManager } from './extensions/ExtensionManager';
import { SyntaxLayer } from './editor/SyntaxLayer';
import { syntaxLanguage } from './editor/syntax';
import { GoToLine } from './editor/GoToLine';
import { revealCaret } from './editor/reveal-caret';
import { WorkspaceSearch } from './workspace/WorkspaceSearch';
import { sourceDigest, type SearchMatch, type SearchResults, type SearchReveal } from './workspace/search';
import type { DiagnosticLocation } from './workspace/diagnostics';
import { linePosition } from './editor/navigation';
import { QuickOpen } from './workspace/QuickOpen';
import type { FileBuffer } from './workspace/buffer';
import type { ReactNode } from 'react';
import { indent, literalMatches, newline, literalReplacements, type FindOptions } from './editor/commands';
import { apiBase } from './account/client';

function selectionOf(input: HTMLTextAreaElement): Selection {
  return { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
}

type Props = {
  initial: FileBuffer & { invalid: boolean }; room: string | null; file: Entry | null; path: string;
  search: (query: string, signal: AbortSignal, options?: FindOptions) => Promise<SearchResults>; searchReveal: SearchReveal | null; onSearchOpen: (match: SearchMatch) => void; onSearchRevealHandled: (id: string) => void;
  locationReveal: DiagnosticLocation | null; onLocationRevealHandled: (id: string) => void;
  entries: Entry[]; filesReady: boolean; onOpenFile: (id: string) => void;
  explorer: ReactNode; tabs: ReactNode; onSave: () => void; onViewState: (state: Partial<FileBuffer>) => void;
  onShare: (empty?: boolean) => Promise<void>; sharing: boolean; navigationAllowed: { current: boolean };
  workspaceName: string; accountEmail?: string; accountName?: string; library: ReactNode; accountControls: ReactNode; onExport: () => Promise<string>; exporting: boolean; runtime: (enabled: boolean) => ReactNode;
};
export function EditorView({ initial, room, file, path, explorer, tabs, onSave, onViewState, onShare, sharing, navigationAllowed, workspaceName, accountEmail, accountName, library, accountControls, onExport, exporting, runtime, entries, filesReady, onOpenFile, search, searchReveal, onSearchOpen, onSearchRevealHandled, locationReveal, onLocationRevealHandled }: Props) {
  const model = initial.model;
  const autoPairs=useMemo(()=>new AutoPairTracker(model),[model]);

  const [roomInput, setRoomInput] = useState('');
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [ready, setReady] = useState(!room);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const session = useRef<CollaborationSession | null>(null);
  useEffect(() => {
    const closeDock = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]:modal')) return;
      const panel = document.querySelector<HTMLDialogElement>('.workbench-dock[open]');
      if (panel) { event.preventDefault(); panel.close(); }
    };
    document.addEventListener('keydown', closeDock);
    return () => document.removeEventListener('keydown', closeDock);
  }, []);
  const compositionDraft = useRef<CompositionDraft | null>(null);
  const remoteSelection = useRef<AnchoredSelection | null>(null);
  const [text, setText] = useState(model.value);
  const [savedText, setSavedText] = useState(initial.saved);
  const [notice, setNotice] = useState(initial.notice);
  const [enabledExtensions, setEnabledExtensions] = useState(() => loadEnabledExtensions(localStorage, bundledExtensions));
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<Selection>(initial.selection ?? { start: 0, end: 0 });
  const [sidebar, setSidebar] = useState(() => window.innerWidth > 760);
  const [navigationRequest, setNavigationRequest] = useState<{ target: 'file' | 'line' | 'workspace'; id: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [findFocusRequest, setFindFocusRequest] = useState(0);
  const [query, setQuery] = useState('');
  const [findOptions, setFindOptions] = useState<FindOptions>({ caseSensitive: true, wholeWord: false });
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [replaceNotice, setReplaceNotice] = useState('');
  const [composingUI, setComposingUI] = useState(false);
  const [jsonDiagnostic,setJsonDiagnostic]=useState<{fileId:string;source:string;result:JsonValidation}|null>(null);
  const [suggestions, setSuggestions] = useState<{ label: string; insertText: string; detail?: string }[]>([]);
  const [, setHistoryRevision] = useState(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const numbers = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const beforeInput = useRef<Selection>({ start: 0, end: 0 });
  const separateInput = useRef(false);
  const escapeTab = useRef(false);
  const commentPrefix = file ? lineCommentPrefix(file.name) : null;
  const canComment = !!commentPrefix && !!file && ready && !initial.invalid && !sharing && !composingUI && connection !== 'rejected';
  const colorLanguage = file ? syntaxLanguage(file.name) : null;
  const colored = !!colorLanguage && !composingUI;
  const dirty = text !== savedText;
  const hits = literalMatches(text, query, findOptions);
  const activeHit = hits.findIndex(hit => hit.start === selection.start && hit.end === selection.end);
  const line = text.slice(0, selection.start).split('\n').length;
  const column = selection.start - (text.slice(0, selection.start).lastIndexOf('\n') + 1) + 1;
  const lineCount = text.split('\n').length;

  useEffect(() => {
    setSuggestions([]);
    if (!room || !file || !/\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i.test(file.name) || !ready || composingUI || selection.start !== selection.end || connection !== 'synced') return;
    const before = text.slice(0, selection.start);
    if (!/(?:\.|[A-Za-z_$][\w$]{1,})$/.test(before)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${apiBase}/api/workspaces/${room}/language/completions`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileId: file.id, text, offset: selection.start }), signal: controller.signal });
        if (response.ok && !controller.signal.aborted) setSuggestions((await response.json()).suggestions ?? []);
      } catch { /* Language assistance is optional; typing must continue. */ }
    }, 450);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [room, file?.id, file?.name, text, selection.start, selection.end, ready, composingUI, connection]);

  const acceptSuggestion = (item: { label: string; insertText: string }) => {
    const input = textarea.current;
    if (!input || !file || !ready || composing.current || selection.start !== selection.end) return;
    const before = model.value.slice(0, selection.start), prefix = /[\w$]*$/.exec(before)?.[0] ?? '';
    const start = selection.start - prefix.length, end = selection.start, after = { start: start + item.insertText.length, end: start + item.insertText.length };
    try { model.replace({ start, end, text: item.insertText }, selectionOf(input), after, true); restoreSelection(after); input.focus(); setSuggestions([]); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not insert suggestion.'); }
  };

  const restoreSelection = (next?: Selection) => {
    const input = textarea.current;
    if (!input) return;
    if (input.value !== model.value) input.value = model.value;
    if (next) input.setSelectionRange(next.start, next.end, next.direction);
    beforeInput.current = selectionOf(input);
    setSelection(beforeInput.current);
  };

  useEffect(() => {
    if (!searchReveal || searchReveal.match.fileId !== file?.id || !ready || composingUI || initial.invalid || connection === 'rejected') return;
    let active = true; const snapshot = model.value; const request = searchReveal;
    void sourceDigest(snapshot).then(hash => {
      if (!active) return;
      const match = request.match;
      if (model.value !== snapshot || hash !== match.sourceHash || match.start < 0 || match.end > snapshot.length || match.end <= match.start) setError('This file changed since the search. Search again for current match positions.');
      else if (textarea.current) {
        setError(''); model.breakHistory(); textarea.current.focus(); restoreSelection({ start: match.start, end: match.end }); revealCaret(textarea.current, match.start);
        if (numbers.current) numbers.current.scrollTop = textarea.current.scrollTop;
      }
      onSearchRevealHandled(request.requestId);
    }).catch(() => { if (active) { setError('Could not verify this search result. Search again.'); onSearchRevealHandled(request.requestId); } });
    return () => { active = false; };
  }, [searchReveal, model, ready, composingUI, connection]);

  useEffect(() => {
    if (!locationReveal || locationReveal.fileId !== file?.id || !ready || composingUI || initial.invalid || connection === 'rejected') return;
    try {
      const position = linePosition(model.value, `${locationReveal.line}:${locationReveal.column}`);
      if (textarea.current) {
        setError(''); model.breakHistory(); textarea.current.focus();
        restoreSelection({ start: position.offset, end: position.offset }); revealCaret(textarea.current, position.offset);
        if (numbers.current) numbers.current.scrollTop = textarea.current.scrollTop;
      }
    } catch { setError('This diagnostic location is stale. Run Check project again.'); }
    onLocationRevealHandled(locationReveal.requestId);
  }, [locationReveal, model, ready, composingUI, connection]);

  const history = (kind: 'undo' | 'redo') => {
    if (composing.current) return;
    const next = model[kind]();
    restoreSelection(next);
    setHistoryRevision(value => value + 1);
    textarea.current?.focus();
  };

  const save = () => {
    if (composing.current) return;
    try {
      onSave();
      setSavedText(model.value);
      setNotice(room ? 'Snapshot saved in this browser only; it is not restored into shared rooms. Download to keep a file.' : 'Draft saved in this browser. Download a file for a separate copy.');
      setError('');
    } catch {
      setError('Browser storage is unavailable or full. Download your file to keep your changes.');
    }
  };

  const openSearch = () => {
    setSearchOpen(true); setFindFocusRequest(request => request + 1);
  };
  // Palette actions may run outside a discrete input event. Wait for the Find
  // row to commit instead of assuming a frame callback will see its input ref.
  useLayoutEffect(() => { if (searchOpen) findInput.current?.focus(); }, [searchOpen, findFocusRequest]);

  useEffect(() => {
    if (!room || initial.invalid || !file) return;
    const live = new CollaborationSession(model, documentName(room, file.id), (state, initialized) => {
      setConnection(state);
      if (initialized) setReady(true);
    }, setParticipants, accountName);
    session.current = live;
    return () => { session.current = null; live.destroy(); };
  }, [model, room, initial.invalid, file?.id]);

  useEffect(() => { if (accountName) session.current?.setDisplayName(accountName); }, [accountName]);

  useEffect(() => {
    if (ready && !composingUI) session.current?.publishSelection(selection);
  }, [selection, ready, composingUI]);

  useEffect(() => {
    const captureRemoteSelection = (transaction: Y.Transaction) => {
      remoteSelection.current = null;
      if (transaction.origin !== model.origin && transaction.origin !== model.history && !composing.current && textarea.current) {
        remoteSelection.current = model.anchor(selectionOf(textarea.current));
      }
    };
    model.doc.on('beforeTransaction', captureRemoteSelection);
    const update = () => {
      if (!composing.current) {
        const input = textarea.current;
        if (input && input.value !== model.value) input.value = model.value;
        if (input && remoteSelection.current) {
          const mapped = model.resolve(remoteSelection.current);
          input.setSelectionRange(mapped.start, mapped.end, mapped.direction);
          beforeInput.current = selectionOf(input);
          setSelection(beforeInput.current);
          remoteSelection.current = null;
        }
        setText(model.value);
        setHistoryRevision(value => value + 1);
      }
    };
    const input = textarea.current;
    if (!input) return;
    model.text.observe(update);
    if (initial.selection) input.setSelectionRange(initial.selection.start, initial.selection.end, initial.selection.direction);
    input.scrollTop = initial.scrollTop ?? 0;
    input.scrollLeft = initial.scrollLeft ?? 0;
    if (numbers.current) numbers.current.scrollTop = input.scrollTop;
    const capture = (event: InputEvent) => {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        history(event.inputType === 'historyUndo' ? 'undo' : 'redo');
        return;
      }
      if (!composing.current) {
        beforeInput.current = selectionOf(input);
        if (input.selectionStart !== input.selectionEnd) model.breakHistory();
      }
      separateInput.current = /paste|drop|replacement/i.test(event.inputType);
    };
    input.addEventListener('beforeinput', capture);
    return () => {
      input.removeEventListener('beforeinput', capture);
      model.text.unobserve(update);
      model.doc.off('beforeTransaction', captureRemoteSelection);
      onViewState({ selection: selectionOf(input), scrollTop: input.scrollTop, scrollLeft: input.scrollLeft,
        ...(composing.current && input.value !== model.value ? { recoveryText: input.value } : {}) });
      compositionDraft.current?.destroy();
      model.breakHistory();
    };
  }, [model]);

  useEffect(() => {
    const media = matchMedia('(max-width: 760px)');
    const collapse = () => { if (media.matches) setSidebar(false); };
    media.addEventListener('change', collapse);
    return () => media.removeEventListener('change', collapse);
  }, []);

  useEffect(() => {
    if (!dirty && !composingUI) return;
    const warn = (event: BeforeUnloadEvent) => { if (!navigationAllowed.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, composingUI, navigationAllowed]);

  const commitInput = (input: HTMLTextAreaElement, isolated = false) => {
    const next = selectionOf(input);
    try {
      model.applyInput(input.value, beforeInput.current, next, isolated || separateInput.current);
      setError('');
      beforeInput.current = next;
      setSelection(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This edit could not be applied.');
      restoreSelection(beforeInput.current);
    }
    separateInput.current = false;
  };

  const applyCommand = (command: ReturnType<typeof indent> | ReturnType<typeof newline>):boolean => {
    const input = textarea.current;
    if (!input || !file || !ready || initial.invalid || sharing || composing.current || composingUI || connection === 'rejected') return false;
    try {
      if ('changes' in command) model.replaceMany(command.changes, selectionOf(input), command.selection);
      else model.replace(command.change, selectionOf(input), command.selection, true);
      restoreSelection(command.selection); input.focus();
      setError('');return true;
    } catch (reason) { setError(String(reason));return false; }
  };

  const indentSelection = (outdent = false) => {
    const input = textarea.current;
    if (!input || composing.current) return;
    try { applyCommand(indent(model.value, selectionOf(input), outdent)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const validateActiveJson = () => {
    if(!file||!textarea.current||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected'||!/\.json$/i.test(file.name))return;
    setJsonDiagnostic({fileId:file.id,source:model.value,result:validateJson(model.value)});setError('');setNotice('');textarea.current.focus();
  };
  const goToJsonError = () => {
    if(!jsonDiagnostic||jsonDiagnostic.result.valid||jsonDiagnostic.fileId!==file?.id||jsonDiagnostic.source!==model.value||!textarea.current||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected'||!/\.json$/i.test(file.name))return;
    const at=jsonDiagnostic.result.offset;model.breakHistory();textarea.current.focus();restoreSelection({start:at,end:at});revealCaret(textarea.current,at);
    if(numbers.current)numbers.current.scrollTop=textarea.current.scrollTop;
  };

  const goToBracket = (selectContents=false) => {
    const input=textarea.current,language=file?syntaxLanguage(file.name):null;
    if(!input||!file||!language||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected')return;
    try{
      const selection=selectionOf(input),caret=selection.direction==='backward'?selection.start:selection.end;
      let target:Selection;
      if(selectContents)target=bracketContents(model.value,caret,language);
      else {const at=matchingBracket(model.value,caret,language);target={start:at,end:at};}
      model.breakHistory();input.focus();restoreSelection(target);revealCaret(input,target.direction==='backward'?target.start:target.end);
      if(numbers.current)numbers.current.scrollTop=input.scrollTop;setError('');
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  };

  const expandToBrackets = () => {
    const input=textarea.current,language=file?syntaxLanguage(file.name):null;
    if(!input||!file||!language||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected')return;
    try{
      const target=expandBracketSelection(model.value,selectionOf(input),language);
      model.breakHistory();input.focus();restoreSelection(target);revealCaret(input,target.direction==='backward'?target.start:target.end);
      if(numbers.current)numbers.current.scrollTop=input.scrollTop;setError('');
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  };

  const wrapInPair = (pair:WrapPair):boolean => {
    const input=textarea.current;
    if(!input||!file||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected')return false;
    try{
      const command=wrapSelection(model.value,selectionOf(input),pair);
      if(!applyCommand(command))return false;
      revealCaret(input,command.selection.direction==='backward'?command.selection.start:command.selection.end);
      if(numbers.current)numbers.current.scrollTop=input.scrollTop;return true;
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));return false;}
  };

  const formatActiveJson = () => {
    const input=textarea.current;
    if(!input||!file||!ready||initial.invalid||sharing||composing.current||composingUI||connection==='rejected'||!/\.json$/i.test(file.name))return;
    try{
      const command=formatJson(model.value,selectionOf(input));applyCommand(command);
      revealCaret(input,command.selection.direction==='backward'?command.selection.start:command.selection.end);
      if(numbers.current)numbers.current.scrollTop=input.scrollTop;
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  };

  const trimWhitespace = () => {
    const input = textarea.current;
    if (!input || composing.current) return;
    try {
      const command = trimTrailingWhitespace(model.value, selectionOf(input));
      applyCommand(command);
      revealCaret(input, command.selection.direction === 'backward' ? command.selection.start : command.selection.end);
      if (numbers.current) numbers.current.scrollTop = input.scrollTop;
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const toggleComment = () => {
    if (!canComment || !commentPrefix || composing.current || !textarea.current) return;
    const before = selectionOf(textarea.current);
    try {
      const command = toggleLineComments(model.value, before, commentPrefix);
      model.replaceMany(command.changes, before, command.selection);
      restoreSelection(command.selection); textarea.current.focus(); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const duplicate = (direction: 'above' | 'below') => {
    const input = textarea.current;
    if (!input || !file || !ready || initial.invalid || sharing || composing.current || composingUI || connection === 'rejected') return;
    const before = selectionOf(input);
    try {
      const command = duplicateLines(model.value, before, direction);
      model.replace(command.change, before, command.selection, true);
      restoreSelection(command.selection); input.focus();
      revealCaret(input, command.selection.direction === 'backward' ? command.selection.start : command.selection.end);
      if (numbers.current) numbers.current.scrollTop = input.scrollTop;
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const navigateSearch = (backward = false) => {
    if (!hits.length || composing.current) return;
    const current = textarea.current?.selectionStart ?? 0;
    const position = backward
      ? (hits.filter(hit => hit.start < current).at(-1) ?? hits.at(-1)!)
      : (hits.find(hit => hit.start > current || (hit.start === current && activeHit === -1)) ?? hits[0]);
    const input = textarea.current!;
    input.focus();
    input.setSelectionRange(position.start, position.end);
    input.scrollTop = Math.max(0, (text.slice(0, position.start).split('\n').length - 5) * 24);
    if (numbers.current) numbers.current.scrollTop = input.scrollTop;
    model.breakHistory();
    setSelection(selectionOf(input));
  };

  const replaceMatches = (all: boolean) => {
    if (composing.current || !ready || initial.invalid || !file || connection === 'rejected') return;
    const input = textarea.current!;
    const before = selectionOf(input);
    // Recompute on click: a collaborator may have edited since the last render.
    const changes = literalReplacements(model.value, query, replacement, findOptions);
    const selected = changes.find(change => change.start === before.start && change.end === before.end);
    const target = selected ?? changes.find(change => change.start >= before.end) ?? changes[0];
    if (!target) return;
    const after = all ? { start: 0, end: 0 } : { start: target.start + replacement.length, end: target.start + replacement.length };
    try {
      const count = model.replaceMany(all ? changes : [target], before, after);
      restoreSelection(after);
      setError('');
      setReplaceNotice(count ? `Replaced ${count} ${count === 1 ? 'match' : 'matches'}.` : 'No changes needed.');
      input.focus();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([model.value], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file?.name ?? 'recovered.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Downloaded ${file?.name ?? 'file'}.`);
  };

  const joinRoom = (id: string) => {
    const normalized = id.trim().toLowerCase();
    if (!ROOM_PATTERN.test(normalized)) {
      setError('Room names need 3-48 lowercase letters, digits or hyphens.');
      return;
    }
    location.assign(`/?room=${encodeURIComponent(normalized)}`);
  };

  const paletteEnabled = !initial.invalid && !sharing && !composingUI && connection !== 'rejected';
  const editReady = !!file && ready && paletteEnabled;
  const toggleExtension = (id: string) => {
    const next = enabledExtensions.includes(id) ? enabledExtensions.filter(item => item !== id) : [...enabledExtensions, id];
    setEnabledExtensions(next);
    try { localStorage.setItem(ENABLED_EXTENSIONS_KEY, JSON.stringify(next)); } catch { setNotice('Extension selection could not be saved in this browser.'); }
  };
  const contributedActions = extensionActions(bundledExtensions, enabledExtensions, editReady ? { path, text: model.value, selection } : null, edit => {
    const input = textarea.current; if (!input || model.value !== text) throw new Error('File changed while the extension command was open. Retry the command.');
    const before = selection, caret = edit.start + edit.text.length, after = { start: caret, end: caret };
    model.replace(edit, before, after, true); restoreSelection(after); input.focus(); setError('');
  }).map(action => ({ ...action, run: () => { try { action.run(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Extension command failed.'); } } }));
  const navigate = (target: 'file' | 'line' | 'workspace') => setNavigationRequest({ target, id: crypto.randomUUID() });
  const editorActions: EditorAction[] = [
    { id: 'navigation.file', label: 'Go to file', keywords: 'quick open filename path', shortcut: 'Ctrl+P', enabled: filesReady && paletteEnabled, disabledReason: 'Wait for workspace files', run: () => navigate('file') },
    { id: 'navigation.bracketContents', label: 'Select bracket contents', keywords: 'paired block inside parentheses braces brackets selection', enabled: editReady && !!colorLanguage, disabledReason: 'Open a ready JS, TS, JSON or Python file', run: () => goToBracket(true) },
    { id: 'navigation.expandBrackets', label: 'Expand selection to brackets', keywords: 'enclosing parent block selection parentheses braces brackets', enabled: editReady && !!colorLanguage, disabledReason: 'Open a ready JS, TS, JSON or Python file', run: expandToBrackets },
    { id: 'edit.wrapParentheses', label: 'Wrap selection in parentheses', keywords: 'surround selected text round bracket pair', enabled: editReady, disabledReason: 'Open a ready file', run: () => wrapInPair('()') },
    { id: 'edit.wrapBrackets', label: 'Wrap selection in brackets', keywords: 'surround selected text square bracket pair', enabled: editReady, disabledReason: 'Open a ready file', run: () => wrapInPair('[]') },
    { id: 'edit.wrapBraces', label: 'Wrap selection in braces', keywords: 'surround selected text curly bracket pair', enabled: editReady, disabledReason: 'Open a ready file', run: () => wrapInPair('{}') },
    { id: 'navigation.bracket', label: 'Go to matching bracket', keywords: 'jump paired parentheses braces brackets', enabled: editReady && !!colorLanguage, disabledReason: 'Open a ready JS, TS, JSON or Python file', run: () => goToBracket() },
    { id: 'navigation.line', label: 'Go to line', keywords: 'jump position column', shortcut: 'Ctrl+G', enabled: editReady, disabledReason: 'Open a ready file', run: () => navigate('line') },
    { id: 'search.workspace', label: 'Search workspace', keywords: 'find across files project', shortcut: 'Ctrl+Shift+F', enabled: filesReady && paletteEnabled, disabledReason: 'Wait for workspace files', run: () => navigate('workspace') },
    { id: 'search.file', label: 'Find in current file', keywords: 'search text literal', shortcut: 'Ctrl+F', enabled: !!file && paletteEnabled, disabledReason: 'Open a file', run: openSearch },
    { id: 'search.replace', label: 'Find and replace', keywords: 'replace text matches', shortcut: 'Ctrl+H', enabled: !!file && paletteEnabled, disabledReason: 'Open a file', run: () => { setReplaceOpen(true); openSearch(); } },
    { id: 'file.save', label: 'Save draft', keywords: 'browser snapshot save', shortcut: 'Ctrl+S', enabled: ready && paletteEnabled, disabledReason: 'Wait for this view to initialize', run: save },
    { id: 'edit.undo', label: 'Undo', keywords: 'reverse local edits history', shortcut: 'Ctrl+Z', enabled: editReady && model.canUndo, disabledReason: !editReady ? 'Open a ready file' : 'Nothing to undo', run: () => history('undo') },
    { id: 'edit.redo', label: 'Redo', keywords: 'restore undone edits history', shortcut: 'Ctrl+Shift+Z', enabled: editReady && model.canRedo, disabledReason: !editReady ? 'Open a ready file' : 'Nothing to redo', run: () => history('redo') },
    { id: 'edit.comment', label: 'Toggle line comment', keywords: 'comment uncomment selected lines', shortcut: 'Ctrl+/', enabled: canComment, disabledReason: !file ? 'Open a file' : !commentPrefix ? 'This file type has no line-comment command' : 'Wait for the editor', run: toggleComment },
    { id: 'edit.duplicateAbove', label: 'Duplicate lines above', keywords: 'copy current selected line block up', shortcut: 'Alt+Shift+↑', enabled: editReady, disabledReason: 'Open a ready file', run: () => duplicate('above') },
    { id: 'edit.duplicateBelow', label: 'Duplicate lines below', keywords: 'copy current selected line block down', shortcut: 'Alt+Shift+↓', enabled: editReady, disabledReason: 'Open a ready file', run: () => duplicate('below') },
    { id: 'inspect.validateJson', label: 'Validate JSON', keywords: 'check syntax diagnostic error line column current file', enabled: editReady && /\.json$/i.test(file?.name??''), disabledReason: 'Open a ready .json file', run: validateActiveJson },
    { id: 'edit.formatJson', label: 'Format JSON', keywords: 'pretty print indent document current file', enabled: editReady && /\.json$/i.test(file?.name??''), disabledReason: 'Open a ready .json file', run: formatActiveJson },
    { id: 'edit.trimWhitespace', label: 'Trim trailing whitespace', keywords: 'cleanup remove spaces tabs line endings current file', enabled: editReady, disabledReason: 'Open a ready file', run: trimWhitespace },
    { id: 'edit.indent', label: 'Indent', keywords: 'tab spaces selected lines indentation', shortcut: 'Tab', enabled: editReady, disabledReason: 'Open a ready file', run: () => indentSelection() },
    { id: 'edit.outdent', label: 'Outdent', keywords: 'shift tab decrease indentation selected lines', shortcut: 'Shift+Tab', enabled: editReady, disabledReason: 'Open a ready file', run: () => indentSelection(true) },
    { id: 'view.shortcuts', label: 'Show keyboard shortcuts', keywords: 'help keys controls', enabled: paletteEnabled, run: () => setHelp(true) },
    ...contributedActions,
  ];

  const connectionLabel = initial.invalid ? 'Invalid room' : !file ? 'No file open' : !room ? 'Single-user session'
    : connection === 'synced' ? 'Synced to local server'
    : connection === 'syncing' ? 'Synchronizing...'
    : connection === 'rejected' ? 'Room connection rejected'
    : connection === 'limited' ? 'Connection limit reached - retrying shortly'
    : connection === 'disconnected' ? 'Disconnected - edits held in this tab'
    : 'Connecting to local server...';

  return (
    <div className="app-shell">
      <a className="skip-link" href="#code-editor">Skip to editor</a>
      <header className="topbar">
        <a className="brand" href="#code-editor" aria-label="CodeRoom editor"><span className="brand-mark"><Code2 size={19} /></span>CodeRoom<span className="version">/ alpha</span></a>
        <div className="breadcrumb"><span>{room ? 'Shared workspace' : 'Local workspace'}</span><ChevronRight size={14} /><strong title={room ? workspaceName : undefined}>{room ? workspaceName : 'Getting started'}</strong></div>
        {accountEmail && <span className="account-email" title={accountEmail}>{accountName || accountEmail}</span>}
        <span className="local-badge"><span />{room ? 'Shared room' : 'Private draft'}</span>
      </header>

      <section className="collaboration-bar" aria-label="Collaboration">
        <div className="workspace-context">
          <div className="workspace-title"><span className="eyebrow">{room ? 'SHARED WORKSPACE' : 'PERSONAL WORKSPACE'}</span><strong>{room ? workspaceName : 'Getting started'}</strong></div>
          {room ? <><span className={`connection-chip ${connection === 'synced' ? 'connected' : ''}`} role="status" data-testid="connection-status">{connectionLabel}</span><span className="room-reference" title={room}>Room: {room}</span></> : <span className="workspace-hint">Your draft stays on this device until you share it.</span>}
        </div>
        <div className="collaboration-tools" role="toolbar" aria-label="Workspace actions">
          {room ? <>
            <button className="text-button" onClick={() => { navigator.clipboard.writeText(location.href).then(() => setNotice('Workspace link copied. Existing members can open it; create invitations under Manage access.')).catch(() => setError('Could not copy. Copy the room URL from your address bar.')); }}>Copy workspace link</button>
            <a href="/">Local editor</a>
          </> : <>
            <button className="save-button" disabled={sharing || composingUI} onClick={() => { setError(''); void onShare().catch(reason => setError(reason instanceof Error ? reason.message : 'Sharing failed.')); }}>{sharing ? 'Sharing...' : 'Share this workspace'}</button>
            <button className="text-button" disabled={sharing || composingUI} onClick={() => { setError(''); void onShare(true).catch(reason => setError(reason instanceof Error ? reason.message : 'Room creation failed.')); }}>Create shared room</button>
            <form onSubmit={event => { event.preventDefault(); joinRoom(roomInput); }}>
              <input aria-label="Room name" placeholder="Enter room name" value={roomInput} onChange={event => setRoomInput(event.target.value)} maxLength={48} />
              <button className="text-button" type="submit">Join room</button>
            </form>
          </>}
          <button className="text-button" disabled={exporting || sharing || composingUI || initial.invalid || (!!room && !!file && connection !== 'synced')} title={room ? 'Download the server-saved workspace as a ZIP' : 'Download all current local files as a ZIP'} onClick={() => { setError(''); void onExport().then(setNotice).catch(reason => setError(reason instanceof Error ? reason.message : 'Export failed.')); }}>{exporting ? 'Exporting...' : 'Download workspace'}</button>
        </div>
      </section>
      {room && <div className="participants" aria-label="Collaborators">
        <span>You{accountName ? `: ${accountName}` : ''}</span>
        {participants.map(person => <span key={person.id} className={`participant-name presence-color-${presenceColor(person.id)}`}><span className="participant-swatch" />{person.name}{person.selection ? ` - Ln ${text.slice(0, person.selection.start).split('\n').length}, Col ${person.selection.start - (text.slice(0, person.selection.start).lastIndexOf('\n') + 1) + 1}${person.selection.end > person.selection.start ? ` (${person.selection.end - person.selection.start} selected)` : ''}` : ''}</span>)}
        <span className="participant-count">{participants.length + 1} in this session</span>
      </div>}
      <div className="workbench-body">
      <nav className="activity-bar" aria-label="Workbench tools">
        <button className={`activity-explorer ${sidebar ? 'active' : ''}`} aria-label="Explorer" title="Explorer" aria-pressed={sidebar} onClick={() => { document.querySelector<HTMLDialogElement>('.workbench-dock[open]')?.close(); setSidebar(true); }}><PanelLeftOpen size={20} /></button>
        <WorkspaceSearch request={navigationRequest?.target === 'workspace' ? navigationRequest.id : undefined} enabled={filesReady && !initial.invalid && !sharing && !composingUI && connection !== 'rejected'} shared={!!room} search={search} onOpen={onSearchOpen} />
        {accountControls}
        <ExtensionManager extensions={bundledExtensions} enabled={enabledExtensions} onToggle={toggleExtension} />
        <CommandPalette actions={editorActions} enabled={paletteEnabled} />
        {library}
      </nav>
      <div className={`workspace ${sidebar ? '' : 'sidebar-hidden'}`}>
        {sidebar && <aside className="sidebar" aria-label="Workspace explorer">
          <button className="icon-button mobile-explorer-close" aria-label="Close explorer" onClick={() => setSidebar(false)}><X size={17} /></button>
          {explorer}
        </aside>}

        <main className="main-panel">
          <div className="editor-topline">
            <div className="tab-group"><button className="icon-button explorer-toggle" aria-label={sidebar ? 'Hide explorer' : 'Show explorer'} onClick={() => setSidebar(value => !value)}>{sidebar ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}</button>{tabs}</div>
            <div className="editor-actions"><QuickOpen request={navigationRequest?.target === 'file' ? navigationRequest.id : undefined} entries={entries} enabled={filesReady && !initial.invalid && !sharing && !composingUI && connection !== 'rejected'} onOpen={onOpenFile} /><button className="icon-button" aria-label="Find text" title="Find text (Ctrl+F)" onClick={openSearch}><Search size={17} /></button><button className="icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!model.canUndo || composingUI || !ready || initial.invalid || !file} onMouseDown={event => event.preventDefault()} onClick={() => history('undo')}><Undo2 size={17} /></button><button className="icon-button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!model.canRedo || composingUI || !ready || initial.invalid || !file} onMouseDown={event => event.preventDefault()} onClick={() => history('redo')}><Redo2 size={17} /></button><button className="icon-button comment-action" aria-label="Toggle line comment" title={commentPrefix ? 'Toggle line comment (Ctrl+/)' : 'Line comments are unavailable for this file type'} disabled={!canComment} onMouseDown={event => event.preventDefault()} onClick={toggleComment}><span aria-hidden="true">{commentPrefix ?? '//'}</span></button><span className="action-divider" /><button className="text-button download-action" onClick={download} disabled={composingUI || initial.invalid || !file}><Download size={15} />Download</button><button className="save-button" onClick={save} disabled={composingUI || !ready || initial.invalid}><Save size={14} />Save draft</button></div>
          </div>
          <div className="file-path"><span>Getting started</span><ChevronRight size={13} /><FileCode2 size={13} /><span>{path || 'No open file'}</span><span className="engine-label">Our editor · Native input + Yjs</span></div>

          {searchOpen && <section className="find-panel" role="search" aria-label="Find in file">
            <div className="find-bar"><Search size={16} /><input ref={findInput} aria-label="Search text" placeholder="Find in this file…" value={query} onChange={event => { setQuery(event.target.value); setReplaceNotice(''); }} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') { event.preventDefault(); navigateSearch(event.shiftKey); } if (event.key === 'Escape') { setSearchOpen(false); textarea.current?.focus(); } }} /><button className="text-button find-option" aria-label="Case sensitive" aria-pressed={findOptions.caseSensitive} title="Match exact letter case" disabled={composingUI} onClick={() => { setFindOptions(current => ({ ...current, caseSensitive: !current.caseSensitive })); setReplaceNotice(''); }}>Aa</button><button className="text-button find-option" aria-label="Whole word" aria-pressed={findOptions.wholeWord} title="Match only outside identifier characters" disabled={composingUI} onClick={() => { setFindOptions(current => ({ ...current, wholeWord: !current.wholeWord })); setReplaceNotice(''); }}>Whole word</button><span className="match-count" aria-live="polite">{query ? `${activeHit >= 0 ? activeHit + 1 : 0} of ${hits.length}` : 'Literal search'}</span><button className="icon-button" aria-label="Previous match" disabled={!hits.length || composingUI} onClick={() => navigateSearch(true)}><ArrowUp size={16} /></button><button className="icon-button" aria-label="Next match" disabled={!hits.length || composingUI} onClick={() => navigateSearch()}><ArrowDown size={16} /></button><button className="text-button" aria-expanded={replaceOpen} onClick={() => setReplaceOpen(value => !value)}>{replaceOpen ? 'Hide replace' : 'Show replace'}</button><button className="icon-button" aria-label="Close search" onClick={() => { setSearchOpen(false); textarea.current?.focus(); }}><X size={16} /></button></div>
            {replaceOpen && <div className="find-bar replace-bar"><input aria-label="Replacement text" placeholder="Replace with (empty deletes)…" value={replacement} onChange={event => { setReplacement(event.target.value); setReplaceNotice(''); }} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') { event.preventDefault(); replaceMatches(false); } if (event.key === 'Escape') { setSearchOpen(false); textarea.current?.focus(); } }} /><button className="text-button" disabled={!hits.length || composingUI || !ready || initial.invalid || !file || connection === 'rejected'} onClick={() => replaceMatches(false)}>Replace next</button><button className="text-button" disabled={!hits.length || composingUI || !ready || initial.invalid || !file || connection === 'rejected'} onClick={() => replaceMatches(true)}>Replace all</button><span className="match-count" role="status">{replaceNotice || `${findOptions.caseSensitive ? 'Case-sensitive' : 'Ignore case'}${findOptions.wholeWord ? ' · whole word' : ''} · current file`}</span></div>}
          </section>}

          {!file && <div className="empty-editor"><FileCode2 size={32} /><h2>No file open</h2><p>Open a file from the explorer or create a new one.</p><button className="text-button" onClick={() => setSidebar(true)}>Open explorer</button></div>}
          {file && <div className="editing-surface">
            <div className="line-numbers" ref={numbers} aria-hidden="true">{Array.from({ length: lineCount }, (_, i) => <div key={i} className={line === i + 1 ? 'current-line' : ''}>{i + 1}</div>)}</div>
            <div className="editor-input-wrap">
            <textarea id="code-editor" className={`code-input${colored ? ' syntax-input' : ''}`} ref={textarea} aria-label="Code editor" aria-describedby="editor-instructions" defaultValue={model.value} readOnly={!ready || initial.invalid || connection === 'rejected'} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" onChange={event => { if (!composing.current) commitInput(event.currentTarget); }}
              onSelect={event => { const next = selectionOf(event.currentTarget); setSelection(next); if (!composing.current) beforeInput.current = next; }}
              onPointerDown={() => model.breakHistory()}
              onPaste={() => { model.breakHistory(); separateInput.current = true; }}
              onCompositionStart={event => {
                composing.current = true;
                setComposingUI(true);
                beforeInput.current = selectionOf(event.currentTarget);
                model.breakHistory();
                compositionDraft.current = new CompositionDraft(model, beforeInput.current);
              }}
              onCompositionEnd={event => {
                const draft = compositionDraft.current;
                compositionDraft.current = null;
                // Keep composing=true while merging: the observer must not replace
                // the native IME buffer halfway through this operation.
                try {
                  const next = draft?.commit(event.currentTarget.value, selectionOf(event.currentTarget));
                  composing.current = false;
                  restoreSelection(next);
                  setText(model.value);
                  setHistoryRevision(value => value + 1);
                  setError('');
                } catch (reason) {
                  composing.current = false;
                  restoreSelection(beforeInput.current);
                  setText(model.value);
                  setError(String(reason));
                }
                remoteSelection.current = null;
                setComposingUI(false);
              }}
              onScroll={event => { if (numbers.current) numbers.current.scrollTop = event.currentTarget.scrollTop; }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return;
                if (suggestions.length && event.key === 'Escape') { event.preventDefault(); setSuggestions([]); return; }
                if (suggestions.length && event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); acceptSuggestion(suggestions[0]); return; }
                const modifier = event.ctrlKey || event.metaKey;
                const typedPair:WrapPair|null=event.key==='('?'()':event.key==='['?'[]':event.key==='{'?'{}':null;
                if(!modifier&&!event.altKey&&!event.currentTarget.readOnly){
                  const current=selectionOf(event.currentTarget);
                  if(typedPair&&current.start!==current.end){event.preventDefault();wrapInPair(typedPair);return;}
                  if(typedPair&&colorLanguage&&canAutoPair(model.value,current.start,colorLanguage)){
                    event.preventDefault();if(wrapInPair(typedPair))autoPairs.record(current.start+1,typedPair);return;
                  }
                  if(current.start===current.end&&event.key.length===1&&')]}'.includes(event.key)&&autoPairs.consume(current.start,event.key)){
                    event.preventDefault();model.breakHistory();const at=current.start+1;restoreSelection({start:at,end:at});revealCaret(event.currentTarget,at);
                    if(numbers.current)numbers.current.scrollTop=event.currentTarget.scrollTop;return;
                  }
                }
                if (!modifier && event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) { event.preventDefault(); duplicate(event.key === 'ArrowUp' ? 'above' : 'below'); return; }
                if (modifier && event.key.toLowerCase() === 'z') { event.preventDefault(); history(event.shiftKey ? 'redo' : 'undo'); return; }
                if (modifier && event.key.toLowerCase() === 'y') { event.preventDefault(); history('redo'); return; }
                if (modifier && !event.altKey && event.key === '/') { event.preventDefault(); toggleComment(); return; }
                if (modifier && event.key.toLowerCase() === 's') { event.preventDefault(); save(); return; }
                if (modifier && event.key.toLowerCase() === 'h') { event.preventDefault(); setReplaceOpen(true); openSearch(); return; }
                if (modifier && !event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); openSearch(); return; }
                if (event.key === 'Escape') { escapeTab.current = true; model.breakHistory(); return; }
                if (event.key === 'Tab') {
                  if (escapeTab.current) { escapeTab.current = false; return; }
                  event.preventDefault(); indentSelection(event.shiftKey); return;
                }
                escapeTab.current = false;
                if (event.key === 'Enter' && !modifier && !event.altKey) { event.preventDefault(); applyCommand(newline(model.value, selectionOf(event.currentTarget))); return; }
                if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) model.breakHistory();
              }} />
            <SyntaxLayer textarea={textarea} text={text} language={colorLanguage} enabled={!composingUI} />
            <PresenceOverlay textarea={textarea} text={text} participants={participants} enabled={!!room && ready && !composingUI && connection !== 'disconnected' && connection !== 'rejected'} />
            {!!suggestions.length && <div className="code-suggestions" role="listbox" aria-label="Code suggestions">{suggestions.slice(0, 8).map((item, index) => <button key={`${item.label}-${index}`} type="button" role="option" aria-selected={index === 0} onPointerDown={event => event.preventDefault()} onClick={() => acceptSuggestion(item)}><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</button>)}</div>}
            </div>
          </div>}
          {runtime(!!room && !!file && ready && connection === 'synced' && !composingUI && !initial.invalid)}
          <div className="editor-bottom"><span id="editor-instructions">Tab to indent <span>·</span> Escape then Tab to leave the editor</span><button className="text-button" onClick={() => setHelp(value => !value)} aria-expanded={help}><Keyboard size={15} />Shortcuts</button></div>
          {help && <div className="shortcut-panel"><span><kbd>Ctrl / ⌘ Z</kbd> Undo</span><span><kbd>Ctrl / ⌘ Shift Z</kbd> Redo</span><span><kbd>Ctrl / ⌘ Shift P</kbd> Commands</span><span><kbd>Ctrl / ⌘ P</kbd> Go to file</span><span><kbd>Ctrl / ⌘ G</kbd> Go to line</span><span><kbd>Ctrl / ⌘ F</kbd> Find</span><span><kbd>Ctrl / ⌘ Shift F</kbd> Workspace search</span><span><kbd>Ctrl / ⌘ H</kbd> Replace</span><span><kbd>Ctrl / ⌘ S</kbd> Save draft</span><span><kbd>Ctrl / ⌘ /</kbd> Toggle line comment</span><span><kbd>Alt Shift ↑ / ↓</kbd> Duplicate lines</span><span><kbd>Shift Tab</kbd> Outdent</span></div>}
          {jsonDiagnostic&&jsonDiagnostic.fileId===file?.id&&jsonDiagnostic.source===text&&/\.json$/i.test(file.name)&&<section className="json-diagnostic" aria-label="JSON validation">
            {jsonDiagnostic.result.valid?<p role="status">Valid JSON syntax. Schema and duplicate-key checks are not included.</p>:<><p role="alert">{jsonDiagnostic.result.message} Line {jsonDiagnostic.result.line}, column {jsonDiagnostic.result.column}.</p><button className="text-button" disabled={!editReady} onClick={goToJsonError}>Go to JSON error</button></>}
          </section>}
          <div className="message-strip"><span className="message-label">EDITOR NOTES</span>{error ? <span role="alert" className="error-text">{error}</span> : <span role="status">{notice || 'Start editing. Drafts stay in this browser when you choose Save draft.'}</span>}<span className="no-runtime">{room ? 'Shared files persist on the local server. Run file executes a saved workspace snapshot in Docker.' : 'Share this workspace to collaborate and run JavaScript, TypeScript or Python in Docker.'}</span></div>
        </main>
      </div>
      </div>
      <footer className="statusbar"><div><span className="status-signal" />{connectionLabel}<span className="status-separator" /><span>{composingUI ? 'Composing…' : dirty ? 'Unsaved changes' : <><Check size={13} />{initial.notice && text === initial.saved ? 'Browser draft' : 'No unsaved changes'}</>}</span></div><div><GoToLine request={navigationRequest?.target === 'line' ? navigationRequest.id : undefined} enabled={!!file && ready && !initial.invalid && !sharing && !composingUI && connection !== 'rejected'} line={line} column={column} getText={() => model.value} onGo={position => {
        if (composing.current || !textarea.current) return;
        model.breakHistory(); textarea.current.focus(); restoreSelection({ start: position.offset, end: position.offset }); revealCaret(textarea.current, position.offset);
        if (numbers.current) numbers.current.scrollTop = textarea.current.scrollTop;
      }} />{selection.end > selection.start && <span>({selection.end - selection.start} selected)</span>}<span className="status-secondary">Spaces: 2</span><span className="status-secondary">UTF-8 · LF</span><span>{file ? languageFor(file.name) : 'No file'}</span><span className="status-secondary">{(new TextEncoder().encode(text).length / 1024).toFixed(1)} / {MAX_BYTES / 1024} KiB</span></div></footer>
    </div>
  );
}
