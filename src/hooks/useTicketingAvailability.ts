import { useEffect, useState } from 'react';
import { supportApi } from '../services/support';

export function useTicketingAvailability() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void supportApi<{ enabled: boolean }>('/status', { guest: true, signal: controller.signal })
      .then(result => setEnabled(result.enabled))
      .catch(loadError => {
        if (!controller.signal.aborted) setError(loadError instanceof Error ? loadError.message : 'Unable to check support availability.');
      });
    return () => controller.abort();
  }, []);

  return { enabled, error };
}
