export async function merchandiseIdentityMatches(db: any, email: string) {
  const matches: { id: string }[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return { data: null, error };
    if (!Array.isArray(data?.users)) return { data: null, error: new Error('Invalid identity response') };
    for (const user of data.users) {
      if (user.email?.trim().toLowerCase() === email.trim().toLowerCase()) matches.push({ id: user.id });
      if (matches.length === 2) return { data: matches, error: null };
    }
    if (data.users.length < 1000) return { data: matches, error: null };
  }
}
