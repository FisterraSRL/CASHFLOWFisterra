'use strict';

const argentinaDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Buenos_Aires'});
const countryPattern=/^[a-z0-9_.-]{1,32}$/i;

async function fetchDollarRates(token,countryCode,now=new Date()){
  if(typeof countryCode!=='string'||!countryPattern.test(countryCode))throw new Error('La empresa no tiene un código de país válido en Finnegans.');
  const date=argentinaDate.format(now);
  const url=new URL('https://api.finneg.com/api/reports/CotizacionVigenteSegunMonedaPaisDeals');
  url.search=new URLSearchParams({
    ACCESS_TOKEN:token,PARAMWEBREPORT_Moneda:'DOL',PARAMWEBREPORT_Pais:countryCode,PARAMWEBREPORT_FechaHasta:date
  }).toString();
  let response;
  try{response=await fetch(url,{method:'GET',redirect:'error',headers:{accept:'application/json'},signal:AbortSignal.timeout(25000)})}
  catch{throw new Error('No se pudo consultar la cotización en Finnegans.')}
  if(!response.ok)throw new Error('Finnegans rechazó la consulta de cotización (HTTP '+response.status+').');
  const raw=await response.text();
  if(Buffer.byteLength(raw)>128*1024)throw new Error('El reporte de cotización supera el tamaño esperado.');
  let rows;
  try{rows=JSON.parse(raw)}catch{throw new Error('Finnegans no devolvió una cotización en formato JSON.')}
  if(!Array.isArray(rows)||rows.length>100)throw new Error('El formato del reporte de cotización no coincide con el esperado.');
  const quotes=rows.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('El reporte contiene una fila de cotización inválida.');
    const fields=Object.fromEntries(Object.entries(row).map(([key,value])=>[key.toLowerCase().replace(/[^a-z0-9]/g,''),value]));
    const positive=(...keys)=>{
      const value=keys.map(key=>fields[key]).find(value=>value!==undefined&&value!==null&&value!=='');
      return (typeof value==='number'||typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value.trim()))&&Number(value)>0&&Number.isFinite(Number(value))?Number(value):null;
    };
    const rate=positive('cotizacion','tipodecambio');
    const buy=positive('cotizacioncomprador','cotizacioncompra','comprador','compra');
    const sell=positive('cotizacionvendedor','cotizacionventa','vendedor','venta');
    if(rate===null&&buy===null&&sell===null)throw new Error('La respuesta de Finnegans no incluye un campo de cotización reconocido.');
    const effectiveDate=fields.fechavigencia||fields.fechacotizacion||fields.fecha;
    return {rate,buy,sell,effectiveDate:typeof effectiveDate==='string'&&/^\d{2,4}[-/]\d{2}[-/]\d{2,4}(?:T[\d:.+Z-]+)?$/.test(effectiveDate)?effectiveDate:null};
  });
  return {date,quotes};
}

module.exports={fetchDollarRates};
