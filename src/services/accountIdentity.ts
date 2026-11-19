import type { Session, SupabaseClient, User } from '@supabase/supabase-js';

type Client = { auth: Pick<SupabaseClient['auth'], 'getSession' | 'getUser' | 'onAuthStateChange'> };

// Refresh display identity without writing the SDK session cache. Explicit JWTs
// keep reads tied to their source session; revisions reject superseded replies.
export function observeAccountIdentity(client: Client, onSession: (session: Session | null) => void, onUser: (user: User) => void) {
  let revision = 0, closed = false;
  let owner: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelTimer = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const apply = (session: Session | null) => {
    if (closed) return;
    const attempt = ++revision;
    owner = session?.user.id ?? null;
    cancelTimer();
    onSession(session);
    if (!session?.access_token) return;
    // Leave the auth callback before calling another SDK method.
    timer = setTimeout(() => {
      timer = undefined;
      if (closed || revision !== attempt) return;
      void client.auth.getUser(session.access_token).then(({ data, error }) => {
        if (!closed && revision === attempt && !error && data.user?.id === owner) onUser(data.user);
      }).catch(() => { /* Keep the local session usable during a network outage. */ });
    }, 0);
  };
  const initialRevision = revision;
  const { data } = client.auth.onAuthStateChange((_event, session) => apply(session));
  void client.auth.getSession().then(result => {
    if (!closed && revision === initialRevision && !result.error) apply(result.data.session);
  }).catch(() => {});
  return {
    // A successful local profile update supersedes an earlier identity read.
    invalidate(expectedOwner: string): boolean {
      if (closed || owner !== expectedOwner) return false;
      revision++; cancelTimer(); return true;
    },
    unsubscribe() { closed = true; revision++; cancelTimer(); data.subscription.unsubscribe(); }
  };
}
