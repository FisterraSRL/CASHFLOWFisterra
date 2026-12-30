'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const store=require('../lib/auth-store.cjs');
const workspace=require('../lib/company-workspace.cjs');
const shared=require('../lib/finnegans-shared.cjs');
const original={mode:process.env.CASHFLOW_AUTH_MODE,readyStore:store.readyStore,sessionByToken:store.sessionByToken,userCompanies:store.userCompanies,
  readCompanyWorkspace:workspace.readCompanyWorkspace,writeCompanyWorkspace:workspace.writeCompanyWorkspace,readCompanyDollarQuotes:workspace.readCompanyDollarQuotes,
  sharedConfig:shared.sharedConfig,sharedToken:shared.sharedToken,fetch:global.fetch};
process.env.CASHFLOW_AUTH_MODE='users';
const own={id:'a0000000-0000-4000-8000-000000000001',code:'EMPRE01',name:'FISTERRA SRL'};
const other={id:'a0000000-0000-4000-8000-000000000002',code:'EMPRE02',name:'OTRA EMPRESA'};
let role='user',seenCompanyId=null,saved=null,accessible=[own];
const sql=async()=>[];
store.readyStore=async()=>sql;
store.sessionByToken=async(_sql,token)=>token==='valid-token-placeholder-aaaaaaaaaaaaaaaa'?{
  user_id:'b0000000-0000-4000-8000-000000000001',company_id:own.id,name:'Usuario',email:'user@example.com',role,
  company_code:own.code,company_name:own.name}:null;
store.userCompanies=async()=>accessible;
let readWorkspace=async companyId=>{seenCompanyId=companyId;return {revision:1,payload:{version:1,state:{data:{CLI:{rows:[]}}},filters:{}},updatedAt:null}};
workspace.readCompanyWorkspace=(...args)=>readWorkspace(...args);
workspace.writeCompanyWorkspace=async(companyId,revision,payload)=>{seenCompanyId=companyId;saved=payload;return {revision:revision+1,updatedAt:new Date().toISOString()}};
workspace.readCompanyDollarQuotes=async ids=>ids.map(companyId=>({companyId,revision:1,quote:null}));
shared.sharedConfig=()=>({enabled:true,sources:{CLI:{filters:{empresa:other.code}}},defaults:{}});
shared.sharedToken=async()=> 'server.token';
for(const path of ['../lib/auth-session.cjs','../lib/workspace-auth.cjs','../api/workspace.js','../api/users.js','../api/companies.js','../api/finnegans-report.js','../api/consolidated.js'])delete require.cache[require.resolve(path)];
const workspaceHandler=require('../api/workspace.js'),usersHandler=require('../api/users.js'),companiesHandler=require('../api/companies.js'),reportHandler=require('../api/finnegans-report.js'),consolidatedHandler=require('../api/consolidated.js');
const ratesHandler=require('../api/finnegans-exchange-rates.js');
test.after(()=>{Object.assign(store,{readyStore:original.readyStore,sessionByToken:original.sessionByToken,userCompanies:original.userCompanies});
  Object.assign(workspace,{readCompanyWorkspace:original.readCompanyWorkspace,writeCompanyWorkspace:original.writeCompanyWorkspace,readCompanyDollarQuotes:original.readCompanyDollarQuotes});
  Object.assign(shared,{sharedConfig:original.sharedConfig,sharedToken:original.sharedToken});global.fetch=original.fetch;
  if(original.mode===undefined)delete process.env.CASHFLOW_AUTH_MODE;else process.env.CASHFLOW_AUTH_MODE=original.mode});
async function call(handler,method,body,cookie='cashflow_session=valid-token-placeholder-aaaaaaaaaaaaaaaa',url='/'){
  const req={method,url,headers:{host:'cashflow.example',origin:'https://cashflow.example','content-type':'application/json',cookie},body};
  const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.statusCode=code;return this},json(value){this.body=value;return this}};
  await handler(req,res);return res;
}
const payload=company=>({version:1,state:{data:{CLI:{rows:[{id:'invoice-1',company}]}}},filters:{CLI:{empresa:own.code}}});
test('dollar quotes cover assigned active companies and query each country once',async t=>{
  const previous=accessible;
  const third={id:'third',code:'EMPRE03',name:'OTRA EMPRESA DE ARGENTINA'};
  accessible=[own,other,third];
  t.after(()=>{accessible=previous});
  const queried=[];
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([
      {Codigo:own.code,Empresa:own.name,CodigoPais:'ARG'},
      {Codigo:other.code,Empresa:other.name,CodigoPais:'CHL'},
      {Codigo:third.code,Empresa:third.name,CodigoPais:'ARG'},
      {Codigo:'FOREIGN',Empresa:'NO ASIGNADA',CodigoPais:'USA'}
    ]);
    queried.push(url.searchParams.get('PARAMWEBREPORT_Pais'));
    return Response.json([{COTIZACION:1600}]);
  });
  assert.equal((await call(ratesHandler,'GET',null,'')).statusCode,401);
  const response=await call(ratesHandler,'GET',null,undefined,'/?companyId=FOREIGN');
  assert.equal(response.statusCode,200);
  assert.deepEqual(queried,['ARG','CHL']);
  assert.deepEqual(response.body.results[0].companies.map(company=>company.name),[own.name,third.name]);
  assert.equal(response.body.argentina.quotes[0].rate,1600);
});
test('ARS reporting obtains the Argentina rate even when the user only has a Chilean company',async t=>{
  const queried=[];
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([{Codigo:own.code,Empresa:own.name,CodigoPais:'CHL'}]);
    const country=url.searchParams.get('PARAMWEBREPORT_Pais');
    queried.push(country);
    return Response.json([{COTIZACION:country==='ARG'?1600:900}]);
  });
  const result=await call(ratesHandler,'GET',null);
  assert.equal(result.statusCode,200);
  assert.deepEqual(queried,['CHL','ARG']);
  assert.deepEqual(result.body.results.map(entry=>entry.countryCode),['CHL']);
  assert.equal(result.body.results[0].quotes[0].rate,900);
  assert.equal(result.body.argentina.quotes[0].rate,1600);
  assert.deepEqual(result.body.argentina.companies,[]);
});
test('the report requests dollar quotes up to the supplied historical cutoff',async t=>{
  const cutoff='2026-11-19';
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([{Codigo:own.code,Empresa:own.name,CodigoPais:'ARG'}]);
    assert.equal(url.searchParams.get('PARAMWEBREPORT_FechaHasta'),cutoff);
    return Response.json([{COTIZACION:1500,FECHAVIGENCIA:'18-11-2026'}]);
  });
  const result=await call(ratesHandler,'GET',null,undefined,'/?cutoff='+cutoff);
  assert.equal(result.statusCode,200);
  assert.equal(result.body.argentina.date,cutoff);
  assert.equal(result.body.argentina.quotes[0].effectiveDate,'18-11-2026');
});
test('workspace requires a session and reads only the selected company row',async()=>{
  assert.equal((await call(workspaceHandler,'GET',null,'')).statusCode,401);
  const result=await call(workspaceHandler,'GET');assert.equal(result.statusCode,200);assert.equal(seenCompanyId,own.id);
});
test('a direct workspace PUT cannot insert another company or widen its report filter',async()=>{
  assert.equal((await call(workspaceHandler,'PUT',{revision:1,payload:payload(other.name)})).statusCode,400);
  assert.equal(saved,null);
  const foreignFilter=payload(own.name);foreignFilter.filters.CLI.empresa=other.code;
  assert.equal((await call(workspaceHandler,'PUT',{revision:1,payload:foreignFilter})).statusCode,400);
  assert.equal((await call(workspaceHandler,'PUT',{revision:1,payload:payload(own.name)})).statusCode,200);
  assert.equal(seenCompanyId,own.id);
  const bankAdjustment=payload(own.name),date='2026-11-19';
  bankAdjustment.state.bankOverrides={[date]:{[JSON.stringify([own.name,'42','USD'])]:0}};
  assert.equal((await call(workspaceHandler,'PUT',{revision:1,payload:bankAdjustment})).statusCode,200);
  assert.deepEqual(saved.state.bankOverrides,bankAdjustment.state.bankOverrides);
  bankAdjustment.state.bankOverrides[date][JSON.stringify([other.name,'42','USD'])]=50;
  assert.equal((await call(workspaceHandler,'PUT',{revision:1,payload:bankAdjustment})).statusCode,400);
});
test('standard user cannot call administrative routes by URL',async()=>{
  role='user';
  assert.equal((await call(usersHandler,'GET')).statusCode,403);
  assert.equal((await call(companiesHandler,'GET')).statusCode,403);
});
test('the quote grid reads and saves only assigned companies without replacing workspace data',async t=>{
  const prior=readWorkspace;
  accessible=[own,other];
  t.after(()=>{readWorkspace=prior;accessible=[own]});
  const existing=payload(other.name);
  existing.filters.CLI.empresa=other.code;
  readWorkspace=async companyId=>{seenCompanyId=companyId;return {revision:4,payload:existing}};
  const url='/api/workspace?dollarQuotes';
  const listed=await call(workspaceHandler,'GET',null,undefined,url);
  assert.deepEqual(listed.body.companies.map(row=>row.companyId),[own.id,other.id]);
  const quote={source:'manual',currency:'CLP',rate:1050};
  assert.equal((await call(workspaceHandler,'PUT',{companyId:'unassigned',revision:4,quote},undefined,url)).statusCode,403);
  assert.equal((await call(workspaceHandler,'PUT',{companyId:other.id,revision:3,quote},undefined,url)).statusCode,409);
  const result=await call(workspaceHandler,'PUT',{companyId:other.id,revision:4,quote},undefined,url);
  assert.equal(result.statusCode,200);
  assert.equal(seenCompanyId,other.id);
  assert.deepEqual(saved,{...existing,state:{...existing.state,dollarQuote:quote}});
});
test('Finnegans query uses the selected company and returns only its rows',async()=>{
  const queried=[];
  global.fetch=async url=>{
    const request=new URL(url);queried.push(request.searchParams.get('PARAMWEBREPORT_Empresa'));
    return new Response(JSON.stringify([{ORGANIZACION:'Cliente',DOCUMENTO:'FV-1',FECHA:'2026-11-01',FECHAVTO:'2026-11-20',IMPORTEMONPPAL:100,MONEDA:'Pesos',EMPRESA:other.name},{ORGANIZACION:'Cliente',DOCUMENTO:'FV-2',FECHA:'2026-11-01',FECHAVTO:'2026-11-20',IMPORTEMONPPAL:200,MONEDA:'Pesos',EMPRESA:own.name}]));
  };
  const result=await call(reportHandler,'POST',{source:'CLI',filters:{empresa:other.code},access_token:'browser.token'});
  assert.equal(result.statusCode,200);assert.deepEqual(queried,[own.code]);
  assert.equal(result.body.rows.length,1);assert.equal(result.body.rows[0].company,own.name);
  assert.equal(result.body.diagnostics.responseBody,'[OCULTO: EL REPORTE INCLUYE OTRAS EMPRESAS]');
});
test('consolidated views read assigned companies, including executed reports, without exposing credentials',async()=>{
  const second={id:'a0000000-0000-4000-8000-000000000003',code:'EMPRE03',name:'SEGUNDA EMPRESA'};
  const read=[];
  accessible=[own,second];
  readWorkspace=async id=>{read.push(id);return {payload:{state:{ref:'2026-11-19',tc:1000,data:{CLI:{rows:[{company:id===own.id?own.name:second.name,m:100,c:'ARS',cat:'Cobranza clientes',f:'2026-11-20'}]},EJC:{rows:[{imp:120,mes:'2026-11',originalCurrency:'ARS'}],period:{from:'2026-11-01',to:'2026-11-19'},applications:[{imp:50,mes:'2026-11'}]},EJP:{rows:[{imp:70,mes:'2026-11',originalCurrency:'ARS'}],period:{from:'2026-11-01',to:'2026-11-19'}}}},filters:{CLI:{cuenta:'PRIVATE'}}},updatedAt:'2026-11-19T10:00:00Z'}};
  try{
    assert.equal((await call(consolidatedHandler,'POST',{companyIds:[own.id,other.id]})).statusCode,403);
    assert.deepEqual(read,[]);
    const result=await call(consolidatedHandler,'POST',{companyIds:[own.id,second.id]});
    assert.equal(result.statusCode,200);assert.deepEqual(read,[own.id,second.id]);
    assert.equal(result.body.workspaces.length,2);
    assert.equal(result.body.workspaces[1].state.data.CLI.rows[0].company,second.name);
    assert.equal(result.body.workspaces[1].state.data.EJC.rows[0].imp,120);
    assert.equal(result.body.workspaces[1].state.data.EJC.applications[0].imp,50);
    assert.equal(result.body.workspaces[1].state.data.EJP.rows[0].imp,70);
    assert.equal(JSON.stringify(result.body).includes('PRIVATE'),false);
    assert.equal((await call(consolidatedHandler,'POST',{companyIds:[own.id,own.id]})).statusCode,400);
  }finally{accessible=[own]}
});
test('bank balances may be requested for another assigned company at the requested cut-off',async t=>{
  const date='2026-12-16';
  accessible=[own,other];
  t.after(()=>{accessible=[own]});
  const queried=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const request=new URL(url);
    queried.push([...request.searchParams].filter(([key])=>key!=='ACCESS_TOKEN'));
    return Response.json([
      {Empresa:own.name,Cuenta:'Cuenta ARS',Moneda:'ARS',SaldoCuenta:5000},
      {Empresa:other.name,Cuenta:'Cuenta CLP',Moneda:'CLP',SaldoCuenta:6000}
    ]);
  });
  assert.equal((await call(reportHandler,'POST',{source:'BCO',companyId:'unassigned',fecha:date})).statusCode,403);
  assert.equal((await call(reportHandler,'POST',{source:'CLI',companyId:other.id})).statusCode,400);
  const result=await call(reportHandler,'POST',{source:'BCO',companyId:other.id,fecha:date});
  assert.equal(result.statusCode,200);
  assert.deepEqual(queried,[[['PARAMETER_FechaCorte',date],['PARAMETER_Empresa',other.code]]]);
  assert.deepEqual(result.body.rows.map(row=>[row.company,row.m]),[[other.name,6000]]);
});
test('background refresh uses the assigned company filters and preserves its other settings',async t=>{
  const priorRead=readWorkspace,priorSaved=saved,priorAccessible=accessible;
  t.after(()=>{readWorkspace=priorRead;saved=priorSaved;accessible=priorAccessible});
  accessible=[own,other];
  const changedDate='2026-12-10';
  const prior={version:1,filters:{CLI:{cuenta:'CLIENTES-02'}},state:{
    data:{CLI:{rows:[{id:'CLI-old',asientoItemId:99}]},PPTO:{rows:[{imp:1500}]}},
    ovr:{'CLI-old':changedDate,'PRV-other':'2026-12-01'},dateChanges:{'CLI|99':{date:changedDate}},
    dollarQuote:{source:'manual',currency:'CLP',rate:950},excludedDocuments:[{key:'excluded'}]
  }};
  readWorkspace=async id=>{assert.equal(id,other.id);return {revision:4,payload:prior}};
  let empty=false;
  const queries=[];
  t.mock.method(globalThis,'fetch',async url=>{
    const query=new URL(url).searchParams;
    queries.push([query.get('PARAMWEBREPORT_Empresa'),query.get('PARAMWEBREPORT_cuenta')]);
    const row={ORGANIZACION:'Cliente',DOCUMENTO:'FV-1',FECHA:'2026-11-01',FECHAVTO:'2026-11-20',IMPORTEMONPPAL:100,MONEDA:'Pesos',ASIENTOITEMID:99};
    return Response.json(empty?[]:[{...row,EMPRESA:other.name},{...row,EMPRESA:own.name}]);
  });
  const request={source:'CLI',companyId:other.id,refreshCompany:true,filters:{cuenta:'IGNORAR'}};
  assert.equal((await call(reportHandler,'POST',{...request,companyId:'unassigned'})).statusCode,403);
  assert.equal((await call(reportHandler,'POST',{...request,companyId:own.id})).statusCode,400);
  const updated=await call(reportHandler,'POST',request);
  assert.equal(updated.statusCode,200);
  assert.equal(updated.body.status,'updated');assert.equal(updated.body.count,1);
  assert.equal(seenCompanyId,other.id);assert.deepEqual(queries,[[other.code,'CLIENTES-02']]);
  const [row]=saved.state.data.CLI.rows;
  assert.equal(row.company,other.name);assert.equal(row.asientoItemId,99);
  assert.deepEqual(saved.state.ovr,{[row.id]:changedDate,'PRV-other':'2026-12-01'});
  assert.deepEqual({...saved.state,data:prior.state.data,ovr:prior.state.ovr},prior.state);
  assert.deepEqual(saved.filters,prior.filters);
  empty=true;
  assert.equal((await call(reportHandler,'POST',request)).body.status,'empty');
  assert.deepEqual(saved.state.data.CLI.rows,prior.state.data.CLI.rows);
  assert.equal(saved.state.data.CLI.lastCheck.status,'empty');
});
test('Chilean supplier balances retain their principal currency from the company catalog',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([
      {Codigo:own.code,Empresa:own.name,CodigoPais:'CHL',CodigoMonedaPrincipal:'CL'}
    ]);
    return Response.json([{Empresa:own.name,Organizacion:'Proveedor',Documento:'FV-CL',
      FechaVto:'2026-12-22',Cuenta:'Proveedores',Moneda:'Pesos chilenos',ImporteMonTran:-90000,ImporteMonPpal:-100000}]);
  });
  const result=await call(reportHandler,'POST',{source:'PRV'});
  assert.equal(result.statusCode,200);
  assert.equal(result.body.rows[0].principalCurrency,'CLP');
  assert.equal(result.body.rows[0].principalAmount,-100000);
});
test('empty bank report retries with the assigned ERP company ID and its principal currency',async t=>{
  const date='2026-12-28',requested=[];
  accessible=[own,other];
  t.after(()=>{accessible=[own]});
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([
      {Codigo:own.code,Empresa:own.name,EmpresaId:12,Activo:true},
      {Codigo:other.code,Empresa:other.name,EmpresaId:8116,CodigoPais:'CHL',CodigoMonedaPrincipal:'CL',Activo:true}
    ]);
    assert.equal(url.searchParams.get('PARAMETER_FechaCorte'),date);
    const selector=url.searchParams.get('PARAMETER_Empresa');
    requested.push(selector);
    return Response.json(selector==='8116'?[
      {Empresa:own.name,Cuenta:'Cuenta ajena sin moneda'},
      {Empresa:other.name,Cuenta:'Banco extranjero USD',SaldoCuenta:6000}
    ]:[]);
  });
  const result=await call(reportHandler,'POST',{source:'BCO',companyId:other.id,fecha:date});
  assert.equal(result.statusCode,200);
  assert.deepEqual(requested,[other.code,'8116']);
  assert.deepEqual(result.body.rows.map(row=>[row.company,row.m,row.c]),[[other.name,6000,'CLP']]);
  assert.equal(JSON.stringify(result.body).includes(own.name),false);
});
test('the bank fallback without a company parameter only returns the assigned company',async t=>{
  const requested=[];
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([{Codigo:own.code,Empresa:own.name,Activo:true}]);
    const selector=url.searchParams.get('PARAMETER_Empresa');
    requested.push(selector);
    return Response.json(selector?[]:[
      {Empresa:other.name,Cuenta:'Foreign account',Moneda:'CLP',SaldoCuenta:9000},
      {Empresa:own.name,Cuenta:'Cuenta ARS',Moneda:'ARS',SaldoCuenta:0}
    ]);
  });
  const result=await call(reportHandler,'POST',{source:'BCO',fecha:'2026-12-28'});
  assert.equal(result.statusCode,200);
  assert.deepEqual(requested,[own.code,null]);
  assert.deepEqual(result.body.rows.map(row=>[row.company,row.m]),[[own.name,0]]);
  assert.equal(JSON.stringify(result.body).includes('Foreign account'),false);
});
test('the bank report resolves its principal balance currency independently from the account currency',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.pathname==='/api/empresaSucursal/list')return Response.json([
      {Codigo:own.code,Empresa:own.name,Activo:true,CodigoPais:'CHL',CodigoMonedaPrincipal:'CL'}
    ]);
    return Response.json([{Empresa:own.name,Cuenta:'Banco USD',MONEDACODIGO:'USD',
      SALDOMONPRINCIPAL:16868952,SALDOMONSECUNDARIA:-52390.01}]);
  });
  const result=await call(reportHandler,'POST',{source:'BCO',fecha:'2026-12-28'});
  assert.equal(result.statusCode,200);
  const [row]=result.body.rows;
  assert.deepEqual([row.c,row.m,row.accountCurrency,row.secondaryAmount],['CLP',16868952,'USD',-52390.01]);
});
