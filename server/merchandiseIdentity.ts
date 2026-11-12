// Resolve only the requested email through a service-role-only database RPC.
// Limit to two matches: callers reject ambiguous identities without listing all users.
export async function merchandiseIdentityMatches(db: any, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return { data: [], error: null };
  const { data, error } = await db.rpc('crm_merchandise_identity_matches', { p_email: normalized });
  if (error) return { data: null, error };
  if (!Array.isArray(data) || data.length > 2 || data.some(user => !user || typeof user.id !== 'string')) {
    return { data: null, error: new Error('Invalid identity response') };
  }
  return { data: data.map(user => ({ id: user.id })), error: null };
}
