import type { RequestHandler } from 'express';

export function createLaunchAvailabilityHandler(read: () => PromiseLike<{ data: unknown; error: unknown } | null>): RequestHandler {
  return async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const unavailable = () => res.status(503).json({ error: 'App availability could not be checked. Please try again.' });
    try {
      const result = await read();
      if (!result) { unavailable(); return; }
      const { data, error } = result;
      if (error || data !== null && (!data || typeof data !== 'object' || Array.isArray(data) || typeof (data as { value?: unknown }).value !== 'boolean')) { unavailable(); return; }
      // A missing setting retains the deliberate default: public launch is off.
      res.json({ enabled: (data as { value: boolean } | null)?.value === true });
    } catch { unavailable(); }
  };
}
