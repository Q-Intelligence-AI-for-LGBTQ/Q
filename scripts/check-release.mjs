import { spawnSync } from 'node:child_process';

// Isolated regression checks only. Live provider diagnostics and production
// audits require separately configured test accounts and are not run here.
const checks = [
  'typecheck',
  'check:local-ai', 'check:ai-safety', 'check:legacy-account-storage', 'check:secure-storage', 'check:account-vault', 'check:account-requests', 'check:encrypted-app-storage', 'check:private-workspaces', 'check:vault-browser', 'check:premium', 'check:shopify-crm',
  'check:staff-permissions', 'check:staff-chat', 'check:staff-chat-notifications',
  'check:crm-notifications', 'check:help-support-release3', 'check:feedback',
  'check:support', 'check:crm-workspace', 'check:comms', 'check:crm-drafts',
  'check:help-video-edit', 'check:support-archive', 'check:online-users',
  'check:webhooks', 'check:brevo-tracking', 'check:public-trust', 'build'
];
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this gate with npm run check:release.');
const argumentsList=process.argv.slice(2);
if(argumentsList.length>1 || argumentsList[0]&&!argumentsList[0].startsWith('--from='))throw new Error('Use --from=<check> to resume a gate after retaining its preceding results.');
const from=argumentsList[0]?.slice('--from='.length);
const start=from===undefined?0:checks.indexOf(from);
if(start<0)throw new Error('Unknown release check to resume from.');
const selected=checks.slice(start);
if(from)console.log(`Resuming at ${from}; preceding results must be retained for the same application source.`);
for (const check of selected) {
  console.log(`\nRelease gate: ${check}`);
  const result = spawnSync(process.execPath, [npm, 'run', check], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`\nPASS: ${selected.length} isolated release gates${from?` (resumed at ${from})`:''}. Hosted acceptance and recovery checks remain separate.`);
