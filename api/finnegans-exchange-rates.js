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
  const assignedCompanies=req.cashflowAuth.companies;
  try{
    const token=await sharedToken();
    const codes=new Set(assignedCompanies.map(company=>company.code));
    const catalog=companyCurrencyMetadata(await fetchCompanyCatalog(token),codes);
    const countries=new Map(),companiesWithoutCountry=[];
    for(const company of assignedCompanies){
      const metadata=catalog.get(company.code);
      if(!metadata?.countryCode){companiesWithoutCountry.push(company.name);continue}
      if(!countries.has(metadata.countryCode))countries.set(metadata.countryCode,[]);
      countries.get(metadata.countryCode).push({id:company.id,name:company.name,principalCurrency:metadata.principalCurrency||null,
        ...(metadata.secondaryCurrency?{secondaryCurrency:metadata.secondaryCurrency}:{})});
    }
    const now=new Date();
    const results=await Promise.all([...countries].map(async ([countryCode,companies])=>{
      try{return {countryCode,companies,...await fetchDollarRates(token,countryCode,now)}}
      catch(error){return {countryCode,companies,error:error.message}}
    }));
    return res.status(200).json({results,companiesWithoutCountry});
  }catch(error){return res.status(502).json({error:error.message})}
};
