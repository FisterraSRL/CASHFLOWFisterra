'use strict';
const {sharedToken}=require('./finnegans-shared.cjs');

function activeCompanies(payload){
  if(!Array.isArray(payload)||payload.length>5000)throw new Error('Finnegans no devolvió un listado de empresas válido.');
  const result=[],codes=new Set(),names=new Set();
  for(const row of payload){
    if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('Finnegans devolvió una empresa inválida.');
    const fields=Object.fromEntries(Object.entries(row).map(([key,value])=>[key.toLowerCase(),value]));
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

async function fetchCompanyCatalog(token){
  token=token||await sharedToken();
  const url=new URL('https://api.finneg.com/api/empresaSucursal/list');
  url.searchParams.set('[updatedSince]','');url.searchParams.set('ACCESS_TOKEN',token);
  let response;
  try{response=await fetch(url,{method:'GET',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(25000)})}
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

function countryCatalogStatus(payload,companies){
  const active=activeCompanies(payload);
  const raw=payload.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key.toLowerCase(),value])));
  const nameKey=name=>String(name||'').trim().replace(/\s+/g,' ').toLocaleUpperCase('es-AR');
  return {
    rows:raw.length,
    activeRows:active.length,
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

module.exports={activeCompanies,fetchActiveCompanies,fetchCompanyCatalog,countryCatalogStatus};
