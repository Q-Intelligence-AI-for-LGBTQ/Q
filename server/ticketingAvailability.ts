export const TICKETING_DISABLED_MESSAGE = 'Q support ticketing is temporarily unavailable. Please contact cs@q-ai.online for assistance.';
export const TICKETING_DISABLED_CODE = 'TICKETING_DISABLED';

export function validateTicketingUpdate(body: unknown): { enabled: boolean } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some(key => !['enabled', 'responderConfirmed'].includes(key)) ||
    typeof value.enabled !== 'boolean' ||
    (value.responderConfirmed !== undefined && typeof value.responderConfirmed !== 'boolean') ||
    (value.enabled === false && value.responderConfirmed !== true)) return null;
  return { enabled: value.enabled };
}

export async function readTicketingEnabled(db: any): Promise<boolean | null> {
  const { data, error } = await db.from('site_settings').select('value').eq('key', 'ticketing_enabled').maybeSingle();
  if (error || (data && typeof data.value !== 'boolean')) {
    console.error('[Ticketing] Availability setting could not be read.', error?.message || 'Invalid setting value.');
    return null;
  }
  return data?.value ?? true;
}

export function sendTicketingUnavailable(res: { status: (code: number) => { json: (body: unknown) => unknown } }, enabled: boolean | null) {
  if (enabled === null) return res.status(503).json({ error: 'Ticketing availability could not be checked. Please try again.', code: 'TICKETING_STATUS_UNAVAILABLE' });
  if (!enabled) return res.status(503).json({ error: TICKETING_DISABLED_MESSAGE, code: TICKETING_DISABLED_CODE });
  return null;
}
