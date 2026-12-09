'use strict';
const {readyStore,sessionByToken,userCompanies}=require('./auth-store.cjs');
const COOKIE='cashflow_session';
const EMBEDDED_COOKIE='__Host-cashflow_embedded_session';
function usersEnabled(){return process.env.CASHFLOW_AUTH_MODE==='users'}
function sessionCookies(req){
  const cookies=new Map();
  const header=req.headers?.cookie;if(typeof header!=='string')return cookies;
  for(const part of header.split(';')){
    const [key,...value]=part.trim().split('=');
    if((key===COOKIE||key===EMBEDDED_COOKIE)&&!cookies.has(key))cookies.set(key,value.join('='));
  }
  return cookies;
}
function cookieTokens(req){return [...new Set(sessionCookies(req).values())].filter(Boolean)}
function cookieToken(req){
  const cookies=sessionCookies(req);
  return cookies.get(COOKIE)||cookies.get(EMBEDDED_COOKIE)||null;
}
function sessionCookie(token,req,maxAge,embedded=false){
  const secure=req.headers?.['x-forwarded-proto']==='https'||process.env.VERCEL==='1';
  if(embedded&&secure)return `${EMBEDDED_COOKIE}=${token||''}; Path=/; HttpOnly; SameSite=None; Max-Age=${maxAge}; Secure; Partitioned`;
  return `${COOKIE}=${token||''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure?'; Secure':''}`;
}
function logoutCookies(req,embedded){
  const cookies=sessionCookies(req);
  if(cookies.get(COOKIE)&&cookies.get(EMBEDDED_COOKIE))return [sessionCookie('',req,0),sessionCookie('',req,0,true)];
  return sessionCookie('',req,0,!!cookies.get(EMBEDDED_COOKIE)||(!cookies.get(COOKIE)&&embedded));
}
async function currentSession(req){
  const token=cookieToken(req);if(!token)return null;
  const sql=await readyStore(),session=await sessionByToken(sql,token);
  if(!session)return null;
  const companies=await userCompanies(sql,session.user_id);
  return {sql,token,user:{id:session.user_id,name:session.name,email:session.email,role:session.role},
    company:session.company_id?{id:session.company_id,code:session.company_code,name:session.company_name}:null,companies};
}
async function authorizeUsers(req,res,{admin=false,company=true}={}){
  let session;try{session=await currentSession(req)}catch{return res.status(503).json({error:'No se pudo verificar la sesión.'}),false}
  if(!session)return res.status(401).json({error:'Iniciá sesión para continuar.'}),false;
  if(admin&&session.user.role!=='admin')return res.status(403).json({error:'Esta función requiere el rol de administrador.'}),false;
  if(company&&!session.company)return res.status(409).json({error:'Seleccioná una empresa habilitada para continuar.'}),false;
  req.cashflowAuth=session;return true;
}
module.exports={COOKIE,usersEnabled,cookieToken,cookieTokens,sessionCookie,logoutCookies,currentSession,authorizeUsers};
