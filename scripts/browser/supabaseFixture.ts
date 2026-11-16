// Test-only alias. The production Vite config never resolves this module.
import * as actual from '../../src/services/supabase.ts';
export * from '../../src/services/supabase.ts';
declare global { interface Window { profileFixtureOwner?: string; profileFixtureChanges?: string[] } }
const enabled = () => new URLSearchParams(location.search).has('profile');
export function getSupabaseEnvConfig() {
  return enabled() ? { url: 'https://fixture.supabase.co', key: 'fixture-public-key', isConfigured: true } : actual.getSupabaseEnvConfig();
}
export function getSupabaseClient(): ReturnType<typeof actual.getSupabaseClient> {
  if (!enabled()) return actual.getSupabaseClient();
  return {
    auth: { getSession: async () => ({ data: { session: { access_token: `fixture-token-${window.profileFixtureOwner ?? 'account-a'}`, user: { id: window.profileFixtureOwner ?? 'account-a' } } }, error: null }) },
    from: () => ({ select: () => ({ eq: (_field: string, owner: string) => ({ maybeSingle: async () => {
      const response = await fetch(`/__fixture/profile/read?owner=${encodeURIComponent(owner)}`);
      return { data: await response.json(), error: null };
    } }) }) })
  } as unknown as ReturnType<typeof actual.getSupabaseClient>;
}
