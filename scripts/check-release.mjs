import { spawnSync } from 'node:child_process';

// Isolated regression checks only. Live provider diagnostics and production
// audits require separately configured test accounts and are not run here.
const checks = [
  'typecheck',
  'check:local-ai', 'check:ai-safety', 'check:legacy-account-storage', 'check:secure-storage', 'check:account-vault', 'check:encrypted-app-storage', 'check:private-workspaces', 'check:vault-browser', 'check:premium', 'check:shopify-crm',
  'check:staff-permissions', 'check:staff-chat', 'check:staff-chat-notifications',
  'check:crm-notifications', 'check:help-support-release3', 'check:feedback',
  'check:support', 'check:crm-workspace', 'check:comms', 'check:crm-drafts',
  'check:help-video-edit', 'check:support-archive', 'check:online-users',
  'check:webhooks', 'check:brevo-tracking', 'check:public-trust', 'build'
];
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this gate with npm run check:release.');
for (const check of checks) {
  console.log(`\nRelease gate: ${check}`);
  const result = spawnSync(process.execPath, [npm, 'run', check], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`\nPASS: all ${checks.length} isolated release gates. Hosted acceptance and recovery checks remain separate.`);
