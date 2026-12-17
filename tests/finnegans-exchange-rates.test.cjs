'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fetchDollarRates}=require('../lib/finnegans-exchange-rates.cjs');

test('dollar quote uses the company country and today in Buenos Aires',async t=>{
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(options.method,'GET');
    assert.equal(url.origin,'https://api.finneg.com');
    assert.equal(url.pathname,'/api/reports/CotizacionVigenteSegunMonedaPaisDeals');
    assert.deepEqual(Object.fromEntries(url.searchParams),{
      ACCESS_TOKEN:'test-token',PARAMWEBREPORT_Moneda:'DOL',PARAMWEBREPORT_Pais:'CHL',PARAMWEBREPORT_FechaHasta:'2026-12-17'
    });
    return Response.json([{FECHA:'17-12-2026',COTIZACIONCOMPRADOR:1000,COTIZACIONVENDEDOR:'1009.79'}]);
  });
  assert.deepEqual(await fetchDollarRates('test-token','CHL',new Date('2026-12-18T01:00Z')),{
    date:'2026-12-17',quotes:[{effectiveDate:'17-12-2026',rate:null,buy:1000,sell:1009.79}]
  });
});

test('dollar quote rejects unrecognized results and omits tokens from errors',async t=>{
  t.mock.method(globalThis,'fetch',async ()=>Response.json([{UNRELATED:1009.79,ACCESS_TOKEN:'test-token'}]));
  await assert.rejects(fetchDollarRates('test-token','CHL'),{message:'La respuesta de Finnegans no incluye un campo de cotización reconocido.'});
});
