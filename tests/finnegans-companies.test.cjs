'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const shared=require('../lib/finnegans-shared.cjs'),originalToken=shared.sharedToken,originalFetch=global.fetch;
shared.sharedToken=async()=> 'server.test.token';
delete require.cache[require.resolve('../lib/finnegans-companies.cjs')];
const {activeCompanies,fetchActiveCompanies,companyCurrencyMetadata}=require('../lib/finnegans-companies.cjs');
test.after(()=>{shared.sharedToken=originalToken;global.fetch=originalFetch});

test('company catalog accepts only activo true and preserves code and name',()=>{
  const result=activeCompanies([{codigo:'INACTIVA',nombre:'Inactiva',activo:false},
    {codigo:'3071022135578',nombre:'GEOLOG ARGENTINA S.A.',descripcion:'Geolog',activo:true},
    {codigo:'TEXTO',nombre:'No activa',activo:'true'}]);
  assert.deepEqual(result,[{code:'3071022135578',name:'GEOLOG ARGENTINA S.A.'}]);
  assert.throws(()=>activeCompanies([{codigo:'A',nombre:'Empresa A',activo:true},{codigo:'B',nombre:'Empresa A',activo:true}]),/repetido/);
});

test('company catalog calls the Finnegans list on the server with a fresh token',async()=>{
  global.fetch=async url=>{
    const request=new URL(url);
    assert.equal(request.pathname,'/api/empresaSucursal/list');
    assert.equal(request.searchParams.get('[updatedSince]'),'');
    assert.equal(request.searchParams.get('ACCESS_TOKEN'),'server.test.token');
    return new Response(JSON.stringify([{codigo:'EMPRE01',nombre:'Empresa Activa',activo:true},{codigo:'INACTIVA',nombre:'Empresa Inactiva',activo:false}]));
  };
  assert.deepEqual(await fetchActiveCompanies(),[{code:'EMPRE01',name:'Empresa Activa'}]);
});

test('company catalog preserves Finnegans country and principal currency codes',()=>{
  assert.deepEqual(activeCompanies([
    {Codigo:'EMPRE01',Empresa:'Empresa Chile',Activo:true,Codigopais:' CHL ',Codigomonedaprincipal:'PESCL'},
    {Codigo:'EMPRE02',Empresa:'Empresa inactiva',Activo:false,Codigopais:'ARG'}
  ]),[{code:'EMPRE01',name:'Empresa Chile',countryCode:'CHL',principalCurrency:'PESCL'}]);
});

test('quote lookup reads metadata for assigned companies even if the ERP omits activo',()=>{
  const rows=[
    {Codigo:'EMPRE01',Empresa:'Fisterra',Codigopais:'ARG',Codigomonedaprincipal:'PES',CodigoMonedaSecundaria:'DOL'},
    {Codigo:'CHILE',Empresa:'Fisterra Chile',Codigopais:'CHL',Activo:false},
    {Codigo:'OTHER',Empresa:'Other',Codigopais:'USA'}
  ];
  assert.deepEqual([...companyCurrencyMetadata(rows,new Set(['EMPRE01','CHILE']))],
    [['EMPRE01',{countryCode:'ARG',principalCurrency:'PES',secondaryCurrency:'DOL'}]]);
  assert.equal(companyCurrencyMetadata([...rows,rows[0]],new Set(['EMPRE01'])).size,0);
});
