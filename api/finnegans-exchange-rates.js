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
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Usá GET para consultar las cotizaciones.'})}
  if(!usersEnabled())return res.status(404).json({error:'La consulta requiere acceso por usuario.'});
  if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'La consulta debe realizarse desde Cashflow.'});
  if(!await authorize(req,res))return;
  const ids=new URL(req.url,'http://localhost').searchParams.getAll('companyId');
  if(ids.length===0)ids.push(req.cashflowAuth.company.id);
  if(ids.length>8||new Set(ids).size!==ids.length)return res.status(400).json({error:'Seleccioná hasta ocho empresas distintas.'});
  const allowed=new Map(req.cashflowAuth.companies.map(company=>[company.id,company]));
  if(ids.some(id=>!allowed.has(id)))return res.status(403).json({error:'No tenés acceso a una de las empresas seleccionadas.'});
  try{
    const token=await sharedToken();
    const codes=new Set(ids.map(id=>allowed.get(id).code));
    const catalog=companyCurrencyMetadata(await fetchCompanyCatalog(token),codes);
    const countries=new Map(),companiesWithoutCountry=[];
    for(const id of ids){
      const company=allowed.get(id),metadata=catalog.get(company.code);
      if(!metadata?.countryCode){companiesWithoutCountry.push(company.name);continue}
      if(!countries.has(metadata.countryCode))countries.set(metadata.countryCode,[]);
      countries.get(metadata.countryCode).push({name:company.name,principalCurrency:metadata.principalCurrency||null});
    }
    const now=new Date();
    const results=await Promise.all([...countries].map(async ([countryCode,companies])=>{
      try{return {countryCode,companies,...await fetchDollarRates(token,countryCode,now)}}
      catch(error){return {countryCode,companies,error:error.message}}
    }));
    return res.status(200).json({results,companiesWithoutCountry});
  }catch(error){return res.status(502).json({error:error.message})}
};
