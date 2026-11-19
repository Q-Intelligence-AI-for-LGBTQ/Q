// Read-only hosted entry-point check. Never logs tokens or submits real accounts.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { parse } from 'dotenv';
import { chromium } from '@playwright/test';

const target=new URL(process.argv[2]);
if(target.protocol!=='https:'||!target.hostname.endsWith('-shw-digital.vercel.app'))throw new Error('Use the verified Q preview URL.');
const oidc=process.env.VERCEL_OIDC_TOKEN||parse(await readFile(process.argv[3]||'.env.local','utf8')).VERCEL_OIDC_TOKEN;
if(!oidc)throw new Error('A short-lived project OIDC token is required.');
const browser=await chromium.launch({channel:process.platform==='win32'?'chrome':undefined,headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}});
const errors=[];const results={target:target.origin,routes:[],pageErrors:errors};
await context.route(url=>url.origin===target.origin,route=>route.continue({headers:{...route.request().headers(),'x-vercel-trusted-oidc-idp-token':oidc}}));
const page=await context.newPage();page.on('pageerror',error=>errors.push(error.name));
try{
  for(const path of ['/app','/crm']){
    const response=await page.goto(new URL(path,target).href,{waitUntil:'domcontentloaded',timeout:60000});
    console.log(JSON.stringify({checking:path,status:response?.status(),currentPath:new URL(page.url()).pathname}));
    const actual=new URL(page.url());
    if(actual.origin!==target.origin||actual.pathname!==path)throw new Error('Preview protection redirected this check. Refresh the project OIDC token before testing sign-in.');
    if(path==='/crm'){
      await page.getByRole('button',{name:'Sign in with Microsoft',exact:true}).waitFor({state:'visible',timeout:30000});
      const reject=page.getByRole('button',{name:'Reject analytics',exact:true});if(await reject.count())await reject.click();
      await page.getByRole('button',{name:'Sign in another way',exact:true}).click();
    }
    await page.locator('input[type="email"]').first().waitFor({state:'visible',timeout:30000});
    const unavailable=await page.getByText(/Secure account access is temporarily unavailable|Supabase is not configured|not configured for this environment/i).count();
    const result={path,status:response?.status(),emailInput:true,passwordInput:await page.locator('input[type="password"]').count(),unavailableMessages:unavailable};
    results.routes.push(result);
    if(result.status!==200||unavailable)throw new Error(`Entry point ${path} is not ready.`);
    if(path==='/app'){
      const email=page.locator('input[type="email"]').first();
      await email.fill(`readiness-probe-${crypto.randomUUID()}@example.test`);
      await page.locator('input[type="password"]').first().fill(`Probe-${crypto.randomUUID()}-no-real-account`);
      const reject=page.getByRole('button',{name:'Reject analytics',exact:true});if(await reject.count())await reject.click();
      const [auth]=await Promise.all([page.waitForResponse(response=>response.url().includes('/auth/v1/token'),{timeout:30000}),page.locator('form').filter({has:email}).first().locator('button[type="submit"]').click()]);
      const body=await auth.json();results.authProbe={status:auth.status(),code:body.error_code||body.code};
      if(auth.status()!==400||!['invalid_credentials','invalid_login_credentials'].includes(results.authProbe.code))throw new Error('Authentication did not return the expected invalid-credentials response for the synthetic probe.');
    }
  }
  const health=await page.request.get(new URL('/api/health/supabase',target).href,{headers:{'x-vercel-trusted-oidc-idp-token':oidc},timeout:60000});
  const healthBody=await health.json();results.health={status:health.status(),services:healthBody.services};
  if(health.status()!==200||!['ok','up'].includes(healthBody.status))throw new Error('Preview backend health is not up.');
  const denied=await page.request.get(new URL('/api/v1/admin/me',target).href,{headers:{'x-vercel-trusted-oidc-idp-token':oidc},timeout:30000});
  results.unauthenticatedAdminStatus=denied.status();
  if(![401,403].includes(denied.status())||errors.length)throw new Error('Entry-point security/browser check failed.');
  await mkdir('artifacts',{recursive:true});await writeFile('artifacts/hosted-entrypoints.json',JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
}catch(error){await mkdir('artifacts',{recursive:true});await page.screenshot({path:'artifacts/hosted-entrypoint-failure.png',fullPage:true}).catch(()=>{});await writeFile('artifacts/hosted-entrypoints.json',JSON.stringify({...results,error:error.name},null,2));throw error;}
finally{await browser.close();}
