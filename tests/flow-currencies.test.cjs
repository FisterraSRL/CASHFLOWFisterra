'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=readFileSync('app/cashflow.src.html','utf8');
const chunk=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end));
const today='2026-12-17';
const context=vm.createContext({reportToday:()=>today,
  AUTH:{company:{id:'chile',name:'Empresa chilena'}},
  S:{data:{CLI:{rows:[{s:'CLI',principalAmount:123000,secondaryAmount:123}]},PRV:{rows:[]}}},
  FINNEGANS_FX:{data:{results:[
    {date:today,companies:[{id:'chile',principalCurrency:'CLP'}],quotes:[{rate:1000,buy:990}]},
    {date:today,companies:[{id:'argentina',principalCurrency:'PES'}],quotes:[{sell:1600,buy:1590}]}
  ]}}
});
vm.runInContext(source.slice(source.indexOf('const balanceDocument='),source.indexOf('const showAmount='))
  +source.slice(source.indexOf('function singleProjection()'),source.indexOf('const isIn=cat=>')),context);
const {singleProjection,companyQuote,secondaryProjectionAmount,usdConversion}=context;

test('consolidation uses reported USD before converting the principal balance',()=>{
  const quote=companyQuote('chile');
  assert.equal(secondaryProjectionAmount({principalAmount:125000,secondaryAmount:77},quote),77);
  assert.equal(secondaryProjectionAmount({principalAmount:125000,secondaryAmount:0},quote),0);
  assert.equal(secondaryProjectionAmount({principalAmount:125000,c:'USD',transactionAmount:120},quote),120);
  assert.equal(secondaryProjectionAmount({principalAmount:-125000,secondaryAmount:null},quote),-125);
  assert.equal(secondaryProjectionAmount({principalAmount:320000,secondaryAmount:100,secondaryCurrency:'EUR'},companyQuote('argentina')),200);
});

test('missing, stale or incompatible quotes never turn a balance into zero',()=>{
  assert.ok(Number.isNaN(secondaryProjectionAmount({principalAmount:125000},companyQuote('missing'))));
  assert.ok(Number.isNaN(secondaryProjectionAmount({principalAmount:125000,principalCurrency:'ARS'},companyQuote('chile'))));
  assert.equal(companyQuote('chile',undefined,'2026-12-18').rate,null);
  assert.equal(secondaryProjectionAmount({principalAmount:50,principalCurrency:'USD'},null),50);
});

test('the audit uses the actual input and rate selected by the same conversion',()=>{
  const quote=companyQuote('chile');
  const converted=usdConversion({principalAmount:125000,c:'CLP',m:130000},quote);
  assert.deepEqual({...converted},{usd:125,source:125000,currency:'CLP',rate:1000,method:'principal'});
  const direct=usdConversion({principalAmount:125000,secondaryAmount:77},quote);
  assert.deepEqual({...direct},{usd:77,source:125000,currency:'CLP',method:'direct'});
});

test('a single company still uses its unconverted principal amount',()=>{
  const projection=singleProjection();
  assert.equal(projection.currency,'CLP');
  assert.equal(projection.amount(context.S.data.CLI.rows[0]),123000);
});

test('consolidated flow converts all projected sources and adjusted opening balances',()=>{
  Object.assign(context,{
    bucket:()=> 'D',fd:date=>date,isIn:cat=>cat==='Cheques en cartera',
    excludedDocuments:state=>state.excludedDocuments||[],documentKey:row=>row.id,
    SRC:Object.fromEntries(['CLI','PRV','CHP','CHT'].map(key=>[key,{n:key}]))
  });
  Object.assign(context.S,{ref:today,incChq:false});
  vm.runInContext(chunk('function bankAccountKey(','function openingByBank(')
    +chunk('const openingBankEntry=','function bankOpeningRows(')
    +chunk('function consolidatedCompanyFlow(','async function loadConsolidated('),context);
  const row=(s,cat,m,extra={})=>({s,id:s+cat,cat,m,c:'CLP',f:today,...extra});
  const account=row('BCO','Banco Chile',10000,{account:'Cuenta CLP',company:'Empresa chilena',bank:'Banco Chile'});
  const adjustedKey=context.bankAccountKey(account);
  const state={data:{
    BCO:{at:today,rows:[account,row('BCO','Banco USD',3,{c:'USD',bank:'Banco USD'})]},
    CHP:{rows:[row('CHP','Cheques emitidos',-3000),row('CHP','Conciliado',-9000,{conciliado:true})]},
    CHT:{rows:[row('CHT','Cheques en cartera',4000,{e:'En Cartera'}),row('CHT','Endosado',9000,{e:'Endosado'})]},
    PRE:{rows:[row('PRE','Préstamos',-1000)]},LEA:{rows:[row('LEA','Leasing',-2000)]},
    ARCA:{rows:[row('ARCA','Plan de pagos ARCA',-5,{c:'USD'})]}
  },bankOverrides:{[today]:{[adjustedKey]:20000}}};
  const flow=context.consolidatedCompanyFlow({state,company:context.AUTH.company},['D']);
  assert.equal(flow.cells.D.opening,23);
  assert.equal(flow.cells.D.in,4);
  assert.equal(flow.cells.D.out,-11);
  assert.equal(flow.cells.D.closing,16);
  assert.equal(flow.banks[0].conversion.source,20000);
  assert.equal(flow.movements.length,5);
  assert.equal(flow.needsQuote,false);
  state.data.BCO.at='2026-12-16';
  const stale=context.consolidatedCompanyFlow({state,company:context.AUTH.company},['D']);
  assert.ok(Number.isNaN(stale.cells.D.closing));
  assert.equal(stale.cells.D.in,4);
});
