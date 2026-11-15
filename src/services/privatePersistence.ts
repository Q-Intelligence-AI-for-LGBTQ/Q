import { AccountVault, isAccountPrivateKey } from './accountVault';

// Explicit adapter for application consumers; never monkey-patches Storage.
// Once encryption is enabled for an account, a missing/locked handle fails
// closed. There is no plaintext fallback for encrypted account keys.
let active: AccountVault | null = null;
function notifyLifecycle(){if(typeof window!=='undefined')window.dispatchEvent(new Event('q-private-storage-changed'));}
export function activatePrivateVault(vault: AccountVault) {
  if (active && active !== vault) active.lock();
  active = vault;
  notifyLifecycle();
}
export function deactivatePrivateVault(vault?: AccountVault) {
  if (vault && active !== vault) { vault.lock(); return; }
  active?.lock(); active = null;
  notifyLifecycle();
}
export function privateVaultOwner(): string | null { return active?.owner ?? null; }
function requireVault(key: string) {
  const vault = active;
  if (!vault || !isAccountPrivateKey(key, vault.owner)) throw new Error('Unlock the matching account vault before accessing private data.');
  return vault;
}
export function readPrivateItem(key: string): string | null { return requireVault(key).getItem(key); }
export async function modifyPrivateItems(key: string, change: (current: Readonly<Record<string, string>>) => Readonly<Record<string, string | null>>): Promise<void> {
  const vault = requireVault(key);
  await vault.modify(change);
}
export async function writePrivateItems(changes: Readonly<Record<string, string | null>>): Promise<void> {
  const keys = Object.keys(changes);
  if (!keys.length) return;
  const vault = requireVault(keys[0]);
  for (const key of keys) if (!isAccountPrivateKey(key, vault.owner)) throw new Error('A private update cannot span accounts.');
  await vault.setItems(changes);
}
