import express from 'express';
import { createHmac } from 'node:crypto';
import { asyncHandler } from '../middleware.js';
import { getAuthenticatedUser } from '../middleware.js';
import { getServiceSupabase, requireAdmin } from './admin.js';
import { isUuid, requireExactObject, writeSecurityEvent } from '../security.js';

function digest(value: string) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!key) throw new Error('Identity signal key is not configured.');
  return createHmac('sha256', key).update(value.trim().toLowerCase()).digest('hex');
}
function emailHash(value: unknown) { return typeof value === 'string' && value.includes('@') ? digest(value) : null; }
function ipHash(value: string | undefined) { return value ? digest(value.replace(/^::ffff:/, '')) : null; }

export const customerBansRouter = express.Router();
customerBansRouter.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store, private');next();});

// Called after authentication so signup and returning-login IPs can be linked without storing raw addresses.
customerBansRouter.post('/signal', asyncHandler(async (req,res) => {
  const identity = await getAuthenticatedUser(req);
  if (!identity) return res.status(401).json({error:'Authentication required.'});
  const db = getServiceSupabase();
  if (!db) return res.status(503).json({error:'Account access checks are temporarily unavailable.'});
  const user = await db.auth.admin.getUserById(identity.user.id);
  const email = emailHash(user.data?.user?.email);
  if (!email) return res.status(400).json({error:'A verified account email is required.'});
  const ip = ipHash(req.ip);
  const {error} = await db.from('customer_access_signals').upsert({user_id:identity.user.id,email_hash:email,ip_hash:ip,user_agent:String(req.get('user-agent')||'').slice(0,512),last_seen_at:new Date().toISOString()},{onConflict:'user_id'});
  if(error) throw error;
  const now=new Date().toISOString();
  const {data:bans,error:banError}=await db.from('customer_access_bans').select('id,expires_at').is('revoked_at',null).or(`email_hash.eq.${email}${ip?`,ip_hash.eq.${ip}`:''}`).lte('starts_at',now);
  if(banError) throw banError;
  const active=(bans||[]).find((ban:any)=>!ban.expires_at||Date.parse(ban.expires_at)>Date.now());
  if(active){await db.auth.admin.updateUserById(identity.user.id,{ban_duration:active.expires_at?`${Math.max(1,Math.ceil((Date.parse(active.expires_at)-Date.now())/1000))}s`:'876000h'});return res.status(403).json({error:'This account is not permitted to access Q.'});}
  return res.json({ok:true});
}));

customerBansRouter.get('/', asyncHandler(async(req,res)=>{
  const admin=await requireAdmin(req,res);if(!admin)return;
  const {data,error}=await admin.serviceSupabase.from('customer_access_bans').select('id,email_hash,ip_hash,user_id,reason,starts_at,expires_at,revoked_at,created_at').order('created_at',{ascending:false}).limit(500);
  if(error)throw error;
  const bans=await Promise.all((data||[]).map(async(ban:any)=>{const target=ban.user_id?await admin.serviceSupabase.auth.admin.getUserById(ban.user_id):null;return {...ban,email:target?.data?.user?.email||null};}));
  return res.json({bans});
}));

customerBansRouter.post('/',asyncHandler(async(req,res)=>{
  const admin=await requireAdmin(req,res);if(!admin)return;
  const {email,userId,days,reason,includeIp}=req.body||{};
  if(!requireExactObject(req.body,['email','userId','days','reason','includeIp'])||typeof email!=='string'||!email.includes('@')||!isUuid(userId)||!(days===null||(Number.isInteger(days)&&days>=1&&days<=36500))||typeof reason!=='string'||reason.length>500||typeof includeIp!=='boolean')return res.status(400).json({error:'Provide the customer email, account ID, ban duration and reason.'});
  if(userId===admin.identity.user.id)return res.status(409).json({error:'You cannot ban your own account.'});
  const user=await admin.serviceSupabase.auth.admin.getUserById(userId);
  if(user.error||!user.data?.user||user.data.user.email?.toLowerCase()!==email.trim().toLowerCase())return res.status(404).json({error:'Customer account not found.'});
  const signal=await admin.serviceSupabase.from('customer_access_signals').select('ip_hash').eq('user_id',userId).maybeSingle();
  if(signal.error)return res.status(503).json({error:'Unable to retrieve access signals.'});
  const expiresAt=days===null?null:new Date(Date.now()+days*86400000).toISOString();
  const {data,error}=await admin.serviceSupabase.from('customer_access_bans').insert({email_hash:digest(email),ip_hash:includeIp?signal.data?.ip_hash||null:null,user_id:userId,reason:reason.trim(),expires_at:expiresAt,created_by:admin.identity.user.id}).select('id').single();
  if(error)throw error;
  const duration=expiresAt?`${days*24}h`:'876000h';
  const updated=await admin.serviceSupabase.auth.admin.updateUserById(userId,{ban_duration:duration});
  if(updated.error){await admin.serviceSupabase.from('customer_access_bans').delete().eq('id',data.id);throw updated.error;}
  await writeSecurityEvent(admin.serviceSupabase,req,{actorId:admin.identity.user.id,subjectId:userId,action:'admin.customer.ban',outcome:'allowed',metadata:{banId:data.id,expiresAt,ipIncluded:includeIp&&!!signal.data?.ip_hash}});
  return res.status(201).json({id:data.id,expiresAt});
}));

customerBansRouter.delete('/:id',asyncHandler(async(req,res)=>{
  const admin=await requireAdmin(req,res);if(!admin)return;
  if(!isUuid(req.params.id))return res.status(400).json({error:'Invalid ban.'});
  const {data,error}=await admin.serviceSupabase.from('customer_access_bans').update({revoked_at:new Date().toISOString()}).eq('id',req.params.id).is('revoked_at',null).select('id,user_id').maybeSingle();
  if(error)throw error;if(!data)return res.status(404).json({error:'Active ban not found.'});
  if(data.user_id)await admin.serviceSupabase.auth.admin.updateUserById(data.user_id,{ban_duration:'none'});
  await writeSecurityEvent(admin.serviceSupabase,req,{actorId:admin.identity.user.id,subjectId:data.user_id||undefined,action:'admin.customer.unban',outcome:'allowed',metadata:{banId:data.id}});
  return res.json({revoked:true});
}));
