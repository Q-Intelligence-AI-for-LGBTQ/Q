import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/** Keep the same content mounted when folded, so private drafts survive. */
export function MobileDisclosure({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <article className={className}>
    <h3 className="sm:hidden">
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}
        className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg text-left text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-600">
        <span className="min-w-0 break-words">{title}</span><ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
    </h3>
    <div id={panelId} className={open ? '' : 'hidden sm:block'}>{children}</div>
  </article>;
}
