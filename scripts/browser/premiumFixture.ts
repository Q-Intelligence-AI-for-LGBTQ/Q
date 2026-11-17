// Only resolved by scripts/browser/vite.config.ts. Never imported by the app.
// Every fixture response is supplied by a Playwright route; no real auth tokens.
export async function premiumRequest(path:string,method='GET',body?:unknown,expectedUser?:string) {
  if(!expectedUser)throw new Error('A fixture owner is required.');
  const response=await fetch(`/__fixture/premium/${path}`,{method,headers:{'Content-Type':'application/json','X-Fixture-Owner':expectedUser},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const payload=await response.json();if(!response.ok)throw new Error(payload.error||'Fixture premium request failed.');return payload;
}
