'use strict';
const {authorize}=require('../lib/workspace-auth.cjs');
const {usersEnabled}=require('../lib/auth-session.cjs');
const {sharedToken}=require('../lib/finnegans-shared.cjs');
const {fetchCompanyCatalog,companyCurrencyMetadata}=require('../lib/finnegans-companies.cjs');
const {fetchDollarRates}=require('../lib/finnegans-exchange-rates.cjs');

module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private');
  res.setHeader('Vercel-CDN-Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  const userMode=usersEnabled();
  if(req.method!=='GET'&&(userMode||req.method!=='POST')){res.setHeader('Allow',userMode?'GET':'GET, POST');return res.status(405).json({error:'Método no permitido.'})}
  if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'La consulta debe realizarse desde Cashflow.'});
  if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.headers.host)throw new Error()}catch{return res.status(403).json({error:'La consulta debe realizarse desde Cashflow.'})}}
  if(!await authorize(req,res))return;
  const cutoff=new URL(req.url||'/','http://localhost').searchParams.get('cutoff');
  const now=new Date();
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Buenos_Aires'}).format(now);
  const cutDate=cutoff&&/^\d{4}-\d{2}-\d{2}$/.test(cutoff)?new Date(cutoff+'T12:00:00Z'):null;
  if(cutoff!==null&&(!cutDate||!Number.isFinite(+cutDate)||cutDate.toISOString().slice(0,10)!==cutoff))return res.status(400).json({error:'La fecha de corte para la cotización no es válida.'});
  const asOf=cutoff&&cutoff<today?cutDate:now;
  const quoteDate=cutoff&&cutoff<today?cutoff:today;
  try{
    let token;
    if(req.method==='POST'){
      if((req.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')return res.status(415).json({error:'El formato de la solicitud debe ser JSON.'});
      if(Number(req.headers['content-length'])>18000)return res.status(413).json({error:'La solicitud es demasiado grande.'});
      let body=req.body;
      if(typeof body==='string'){
        if(Buffer.byteLength(body)>18000)return res.status(413).json({error:'La solicitud es demasiado grande.'});
        try{body=JSON.parse(body)}catch{return res.status(400).json({error:'La solicitud no contiene JSON válido.'})}
      }
      token=body?.access_token;
      if(typeof token!=='string'||!token||token.length>16384||!/^[A-Za-z0-9._~+\/-]+=*$/.test(token))return res.status(400).json({error:'Obtené un token válido antes de consultar la cotización.'});
    }else token=await sharedToken();
    const assignedCompanies=req.cashflowAuth?.companies||[];
    const codes=new Set(assignedCompanies.map(company=>company.code));
    const catalog=codes.size?companyCurrencyMetadata(await fetchCompanyCatalog(token),codes):new Map();
    const countries=new Map(),companiesWithoutCountry=[];
    for(const company of assignedCompanies){
      const metadata=catalog.get(company.code);
      if(!metadata?.countryCode){companiesWithoutCountry.push(company.name);continue}
      if(!countries.has(metadata.countryCode))countries.set(metadata.countryCode,[]);
      countries.get(metadata.countryCode).push({id:company.id,name:company.name,principalCurrency:metadata.principalCurrency||null,
        ...(metadata.secondaryCurrency?{secondaryCurrency:metadata.secondaryCurrency}:{})});
    }
    const argentinaCode=[...countries.keys()].find(code=>/^(ARG|AR)$/i.test(code))||'ARG';
    const assignedCountries=[...countries];
    const requested=countries.has(argentinaCode)?assignedCountries:[...assignedCountries,[argentinaCode,[]]];
    const results=await Promise.all(requested.map(async ([countryCode,companies])=>{
      try{return {countryCode,companies,...await fetchDollarRates(token,countryCode,asOf)}}
      catch(error){return {countryCode,companies,date:quoteDate,error:error.message}}
    }));
    return res.status(200).json({results:results.slice(0,assignedCountries.length),companiesWithoutCountry,
      argentina:results.find(result=>result.countryCode===argentinaCode)});
  }catch(error){return res.status(error.status||502).json({error:error.message})}
};
