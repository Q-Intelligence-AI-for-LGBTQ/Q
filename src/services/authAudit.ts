export type AuthenticationAuditAction = 'auth.sign_in' | 'auth.sign_out';

export async function recordAuthenticationEvent(action: AuthenticationAuditAction, accessToken: string) {
  const response = await fetch('/api/activity/auth-events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ action }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Authentication activity could not be recorded.');
}
