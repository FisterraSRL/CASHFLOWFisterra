'use strict';
const {sharedToken}=require('./finnegans-shared.cjs');
const companyFields=row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key.toLowerCase(),value]));

function activeCompanies(payload){
  if(!Array.isArray(payload)||payload.length>5000)throw new Error('Finnegans no devolvió un listado de empresas válido.');
  const result=[],codes=new Set(),names=new Set();
  for(const row of payload){
    if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('Finnegans devolvió una empresa inválida.');
    const fields=companyFields(row);
    if(fields.activo!==true)continue;
    const code=typeof fields.codigo==='string'?fields.codigo.trim():'';
    const companyName=fields.nombre||fields.empresa;
    const name=typeof companyName==='string'?companyName.trim().replace(/\s+/g,' '):'';
    if(!/^[A-Za-z0-9_./-]{1,64}$/.test(code)||name.length<2||name.length>120)throw new Error('Una empresa activa no tiene código o nombre válidos.');
    if(codes.has(code)||names.has(name.toLocaleUpperCase('es-AR')))throw new Error('El catálogo contiene empresas activas con código o nombre repetido.');
    const countryCode=typeof fields.codigopais==='string'?fields.codigopais.trim():'';
    const principalCurrency=typeof fields.codigomonedaprincipal==='string'?fields.codigomonedaprincipal.trim():'';
    codes.add(code);names.add(name.toLocaleUpperCase('es-AR'));
    result.push({code,name,...(countryCode?{countryCode}:{}),...(principalCurrency?{principalCurrency}:{})});
  }
  return result.sort((a,b)=>a.name.localeCompare(b.name,'es-AR'));
}

async function fetchCompanyCatalog(token,timeoutMs=25000){
  token=token||await sharedToken();
  const url=new URL('https://api.finneg.com/api/empresaSucursal/list');
  url.searchParams.set('[updatedSince]','');url.searchParams.set('ACCESS_TOKEN',token);
  let response;
  try{response=await fetch(url,{method:'GET',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(timeoutMs)})}
  catch{throw new Error('No se pudo consultar el catálogo de empresas de Finnegans.')}
  if(!response.ok)throw new Error(response.status===401||response.status===403?'Finnegans rechazó el acceso al catálogo de empresas.':'Finnegans no pudo devolver el catálogo de empresas.');
  const raw=await response.text();
  if(Buffer.byteLength(raw)>2*1024*1024)throw new Error('El catálogo de empresas supera el límite permitido.');
  let payload;try{payload=JSON.parse(raw)}catch{throw new Error('Finnegans no devolvió un catálogo JSON válido.')}
  return payload;
}

async function fetchActiveCompanies(token){
  return activeCompanies(await fetchCompanyCatalog(token));
}

function companyCurrencyMetadata(payload,allowedCodes){
  // The current session already limits these codes to active, assigned companies.
  // The metadata report can omit activo. It cannot activate or grant access to a company.
  activeCompanies(payload);
  const result=new Map(),seen=new Set();
  for(const row of payload){
    const fields=companyFields(row);
    const code=typeof fields.codigo==='string'?fields.codigo.trim():'';
    if(!allowedCodes.has(code))continue;
    if(seen.has(code)){
      result.delete(code);
      continue;
    }
    seen.add(code);
    if(Object.hasOwn(fields,'activo')&&fields.activo!==true)continue;
    const countryCode=typeof fields.codigopais==='string'?fields.codigopais.trim():'';
    if(!countryCode)continue;
    const principalCurrency=typeof fields.codigomonedaprincipal==='string'?fields.codigomonedaprincipal.trim():null;
    const secondaryValue=fields.codigomonedasecundaria??fields.monedasecundariacodigo??fields.monedasecundaria;
    const secondaryCurrency=typeof secondaryValue==='string'?secondaryValue.trim():'';
    result.set(code,{countryCode,principalCurrency,...(secondaryCurrency?{secondaryCurrency}:{})});
  }
  return result;
}

function companyReportId(payload,code){
  activeCompanies(payload);
  const matches=payload.map(companyFields).filter(row=>String(row.codigo??'').trim()===code);
  if(matches.length!==1||matches[0].activo===false)return null;
  const id=String(matches[0].empresaid??'').trim();
  return /^[1-9]\d{0,9}$/.test(id)&&Number(id)<=2147483647?id:null;
}

function countryCatalogStatus(payload,companies){
  const active=activeCompanies(payload);
  const raw=payload.map(companyFields);
  const nameKey=name=>String(name||'').trim().replace(/\s+/g,' ').toLocaleUpperCase('es-AR');
  return {
    rows:raw.length,
    activeRows:active.length,
    rowsWithActiveField:raw.filter(row=>Object.hasOwn(row,'activo')).length,
    rowsWithCountryField:raw.filter(row=>Object.hasOwn(row,'codigopais')).length,
    countryFields:[...new Set(raw.flatMap(row=>Object.keys(row).filter(key=>/pais|country/i.test(key))))].slice(0,20),
    companies:companies.map(company=>{
      const exact=raw.find(row=>String(row.codigo??'').trim()===company.code);
      const matchingName=exact||raw.find(row=>nameKey(row.nombre||row.empresa)===nameKey(company.name));
      const match=exact?'code':matchingName?'name':'none';
      const country=matchingName?.codigopais;
      const countryCode=typeof country==='string'&&/^[a-z0-9_.-]{1,32}$/i.test(country.trim())?country.trim():null;
      return {name:company.name,match,active:matchingName?.activo===true,countryField:matchingName?Object.hasOwn(matchingName,'codigopais'):false,countryType:country==null?null:typeof country,countryCode};
    })
  };
}

module.exports={activeCompanies,fetchActiveCompanies,fetchCompanyCatalog,companyCurrencyMetadata,companyReportId,countryCatalogStatus};
