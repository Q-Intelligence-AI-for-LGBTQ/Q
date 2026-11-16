import { useCallback, useEffect, useRef, useState } from 'react';
const unavailable = 'App availability could not be checked. Please try again.';

export function useLaunchAvailability() {
  const [enabled, setValue] = useState<boolean | undefined>(undefined);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const setEnabled = useCallback((value: boolean) => { revision.current++; setValue(value); setError(''); }, []);

  useEffect(() => {
    let disposed = false;
    let pending: AbortController | undefined;
    const refresh = async () => {
      pending?.abort();
      const controller = new AbortController(); pending = controller;
      const version = ++revision.current;
      setError('');
      const timeout = window.setTimeout(() => {
        controller.abort();
        if (!disposed && revision.current === version && pending === controller) setError(unavailable);
      }, 20_000);
      try {
        const response = await fetch('/api/v1/admin/site-settings/launch', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Availability request failed.');
        const data = await response.json();
        if (!data || typeof data.enabled !== 'boolean') throw new Error('Invalid availability response.');
        if (!disposed && revision.current === version && pending === controller && !controller.signal.aborted) { setValue(data.enabled); setError(''); }
      } catch {
        // Retain the last successful setting during an outage. Unknown is not
        // maintenance, and a failed poll must not unmount someone's unsaved work.
        if (!disposed && revision.current === version && pending === controller) setError(unavailable);
      } finally { window.clearTimeout(timeout); if (pending === controller) pending = undefined; }
    };
    void refresh();
    const interval = window.setInterval(() => { if (!pending || pending.signal.aborted) void refresh(); }, 15_000);
    window.addEventListener('focus', refresh);
    return () => { disposed = true; pending?.abort(); window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [attempt, setEnabled]);

  return { enabled: enabled ?? false, resolved: enabled !== undefined, error, retry, setEnabled };
}
