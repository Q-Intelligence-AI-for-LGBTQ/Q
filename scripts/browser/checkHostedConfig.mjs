import { readFile } from 'node:fs/promises';
import { parse } from 'dotenv';
const target=new URL(process.argv[2]);
if(target.protocol!=='https:'||!target.hostname.endsWith('-shw-digital.vercel.app'))throw new Error('Use the verified Q preview.');
const env=parse(await readFile('.env.local','utf8'));
const headers={'x-vercel-trusted-oidc-idp-token':env.VERCEL_OIDC_TOKEN};
const response=await fetch(new URL('/app',target),{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
const html=await response.text();let urlPresent=false,keyPresent=false;
for(const match of html.matchAll(/<script[^>]+src="([^"]+)"/g)){
  const asset=new URL(match[1],target);if(asset.origin!==target.origin)continue;
  const code=await(await fetch(asset,{headers,redirect:'error',signal:AbortSignal.timeout(30000)})).text();
  urlPresent ||= code.includes('brnhalxydcakutxiregp.supabase.co');
  keyPresent ||= code.includes('sb_publishable_VRFUAvBGI8f6rfKTtwSTVg_J14r2ovr');
}
const auth=await fetch('https://brnhalxydcakutxiregp.supabase.co/auth/v1/settings',{headers:{apikey:'sb_publishable_VRFUAvBGI8f6rfKTtwSTVg_J14r2ovr'},signal:AbortSignal.timeout(30000)});
const settings=await auth.json();
console.log(JSON.stringify({target:target.origin,status:response.status,browserSupabaseUrlPresent:urlPresent,browserPublishableKeyPresent:keyPresent,authSettingsStatus:auth.status,emailProviderEnabled:settings.external?.email}));
if(!urlPresent||!keyPresent||auth.status!==200)process.exitCode=1;
