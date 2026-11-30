export function canManageSupportTickets(role: string): boolean {
  return role === 'partner_admin' || role === 'cs_manager';
}
