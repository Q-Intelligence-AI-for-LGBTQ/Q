import React, { useEffect, useRef } from 'react';
import { emailFont, sanitizeEmailBody } from '../services/emailFormatting';

export default function EmailRichEditor({ value, onChange, disabled = false }: { value: string; onChange: (html: string) => void; disabled?: boolean }) {
  const editor = useRef<HTMLDivElement>(null);
  const selection = useRef<Range | null>(null);
  useEffect(() => { if (editor.current && editor.current.innerHTML !== value) editor.current.innerHTML = sanitizeEmailBody(value); }, [value]);
  const remember = () => { const current = window.getSelection(); if (current?.rangeCount && editor.current?.contains(current.anchorNode)) selection.current = current.getRangeAt(0).cloneRange(); };
  function command(name: string, argument?: string) {
    editor.current?.focus();
    if (selection.current) { const current = window.getSelection(); current?.removeAllRanges(); current?.addRange(selection.current); }
    document.execCommand(name, false, argument);
    if (name === 'fontSize') for (const font of editor.current?.querySelectorAll<HTMLElement>('font[size]') || []) {
      font.style.fontSize = `${[10,12,14,18,24,28,32][Number(font.getAttribute('size')) - 1] || 14}px`;
    }
    remember();
    onChange(editor.current?.innerHTML || '');
  }
  const button = 'min-h-10 rounded-lg border border-slate-600 px-3 text-sm disabled:opacity-40';
  return <div className="mt-2 rounded-xl border border-slate-600">
    <div role="toolbar" aria-label="Email formatting" className="flex flex-wrap items-center gap-2 border-b border-slate-600 p-2">
      {([['bold','Bold'],['italic','Italic'],['underline','Underline'],['justifyLeft','Align left'],['justifyCenter','Centre']] as const).map(([name,label]) => <button key={name} type="button" disabled={disabled} className={button} onMouseDown={e => e.preventDefault()} onClick={() => command(name)}>{label}</button>)}
      <label className="text-sm">Font size <select aria-label="Font size" disabled={disabled} defaultValue="3" className="rounded-lg bg-slate-900 p-2" onChange={e => command('fontSize', e.target.value)}>{[[1,10],[2,12],[3,14],[4,18],[5,24],[6,28],[7,32]].map(([value,size]) => <option key={value} value={value}>{size}px</option>)}</select></label><span className="text-xs text-slate-400">Inter</span>
    </div>
    <div ref={editor} role="textbox" aria-label="Email message" aria-multiline="true" contentEditable={!disabled} suppressContentEditableWarning style={{ fontFamily: emailFont, fontSize: 14, minHeight: 180, whiteSpace: 'pre-wrap' }} className="p-3 outline-none" onKeyUp={remember} onMouseUp={remember} onBlur={remember} onInput={() => { remember(); onChange(editor.current?.innerHTML || ''); }} onPaste={e => { e.preventDefault(); command('insertHTML', sanitizeEmailBody(e.clipboardData.getData('text/html') || e.clipboardData.getData('text/plain').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\n/g,'<br>'))); }} />
  </div>;
}
