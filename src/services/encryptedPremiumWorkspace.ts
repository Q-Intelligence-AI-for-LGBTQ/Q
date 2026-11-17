import { emptyWorkspace, validWorkspace, workspaceKey, type PremiumWorkspace } from './premiumWorkspace';
import { modifyPrivateItems, readPrivateItem } from './privatePersistence';

export function rawWorkspace(owner: string): string | null { return readPrivateItem(workspaceKey(owner)); }
export function readEncryptedWorkspace(owner: string): PremiumWorkspace {
  const raw = rawWorkspace(owner);
  if (raw === null) return emptyWorkspace();
  const value = JSON.parse(raw);
  if (!validWorkspace(value)) throw new Error('Your saved workspace needs recovery. Export it before changing it.');
  return value;
}
export async function writeEncryptedWorkspace(owner: string, value: PremiumWorkspace, expected: string | null): Promise<string> {
  const captured = structuredClone(value);
  if (!validWorkspace(captured)) throw new Error('The workspace could not be validated. Your draft has been kept.');
  const key = workspaceKey(owner), text = JSON.stringify(captured);
  await modifyPrivateItems(key, current => {
    if ((current[key] ?? null) !== expected) throw new Error('The saved workspace changed. Export your draft before reloading the saved copy.');
    return { [key]: text };
  });
  window.dispatchEvent(new CustomEvent('q-local-change', { detail: { key, owner } }));
  return text;
}
