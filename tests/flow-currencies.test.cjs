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
    {countryCode:'CHL',date:today,companies:[{id:'chile',principalCurrency:'CL',secondaryCurrency:'EUR'}],quotes:[{rate:1000,buy:990}]},
    {date:today,companies:[{id:'argentina',principalCurrency:'PES'}],quotes:[{sell:1628,buy:1590}]}
  ]}}
});
vm.runInContext(source.slice(source.indexOf('const balanceDocument='),source.indexOf('const showAmount='))
  +source.slice(source.indexOf('function singleProjection()'),source.indexOf('const isIn=cat=>'))
  +chunk('function bankAccountKey(','function bankBalance(')
  +chunk('const openingBankEntry=','function bankOpeningRows(')
  +chunk('function bankAmountInPrincipal(','/* ---------- movimientos ---------- */')
  +chunk('function hasManualOpening(','async function loadConsolidated('),context);
const {singleProjection,companyQuote,consolidatedUsdAmount,usdConversion}=context;

test('consolidation revalues the principal at the country rate despite alternate USD amounts',()=>{
  const quote=companyQuote('chile');
  assert.equal(consolidatedUsdAmount({principalAmount:125000,secondaryAmount:77},quote),125);
  assert.equal(consolidatedUsdAmount({principalAmount:125000,secondaryAmount:0},quote),125);
  assert.equal(consolidatedUsdAmount({principalAmount:125000,c:'USD',m:120,transactionAmount:120},quote),125);
  assert.equal(consolidatedUsdAmount({principalAmount:-125000,secondaryAmount:null},quote),-125);
  assert.equal(consolidatedUsdAmount({principalAmount:1000,secondaryAmount:2},companyQuote('argentina')),1000/1628);
  assert.equal(consolidatedUsdAmount({c:'USD',m:120},quote),120);
  assert.ok(Number.isNaN(consolidatedUsdAmount({secondaryAmount:77},quote)));
});

test('missing, stale or incompatible quotes never turn a balance into zero',()=>{
  assert.ok(Number.isNaN(consolidatedUsdAmount({principalAmount:125000,secondaryAmount:77},companyQuote('missing'))));
  assert.ok(Number.isNaN(consolidatedUsdAmount({principalAmount:125000,principalCurrency:'ARS',c:'USD',m:100},companyQuote('chile'))));
  assert.equal(companyQuote('chile',undefined,'2026-12-18').rate,null);
  assert.equal(consolidatedUsdAmount({principalAmount:50,principalCurrency:'USD'},null),50);
});
test('uses the latest reported ERP quote at or before cutoff and honors the selected manual rate',()=>{
  const quotes={date:today,countryCode:'CHL',companies:[{id:'chile',principalCurrency:'CLP'}],
    quotes:[{rate:1050,effectiveDate:'18-12-2026'},{rate:900,effectiveDate:'12-12-2026'},{rate:1000,effectiveDate:'16-12-2026'}]};
  assert.equal(companyQuote('chile',[quotes],today,{source:'erp',currency:'CLP',rate:1111}).rate,1000);
  assert.equal(companyQuote('chile',[quotes],today,{source:'manual',currency:'CLP',rate:1111}).rate,1111);
  assert.equal(companyQuote('chile',[quotes],today,{source:'manual',currency:'ARS',rate:1111}).rate,1000);
});

test('the audit uses the actual input and rate selected by the same conversion',()=>{
  const quote=companyQuote('chile');
  const converted=usdConversion({principalAmount:125000,c:'CLP',m:130000},quote);
  assert.deepEqual({...converted},{usd:125,source:125000,currency:'CLP',rate:1000,method:'principal'});
  const direct=usdConversion({c:'USD',m:77},quote);
  assert.deepEqual({...direct},{usd:77,source:77,currency:'USD',method:'direct'});
});

test('a single company still uses its unconverted principal amount',()=>{
  const projection=singleProjection();
  assert.equal(projection.currency,'CLP');
  assert.equal(projection.amount(context.S.data.CLI.rows[0]),123000);
});

test('an individual USD view values the same principal at the company rate',()=>{
  const primary=context.singleProjection();
  assert.equal(context.singleFlowAmounts(primary,'principal').convert(123000),123000);
  const usd=context.singleFlowAmounts(primary,'USD');
  assert.equal(usd.currency,'USD');
  assert.equal(usd.convert(-123000),-123);
  assert.equal(usd.needsQuote,false);
  const unavailable=context.singleFlowAmounts({currency:'ARS'},'USD');
  assert.equal(unavailable.needsQuote,true);
  assert.ok(Number.isNaN(unavailable.convert(100)));
});

test('a configured secondary currency other than USD uses the corresponding reported amounts',()=>{
  const primary=context.singleProjection();
  assert.equal(primary.secondaryCurrency,'EUR');
  const display=context.singleFlowAmounts(primary,primary.secondaryCurrency);
  assert.equal(display.convert(123000,{s:'CLI',secondaryAmount:111}),111);
  assert.ok(Number.isNaN(display.convert(123000,{s:'CLI',secondaryAmount:123,secondaryCurrency:'USD'})));
  assert.ok(Number.isNaN(display.convert(123000,{s:'BCO',secondaryAmount:110,adjusted:true})));
});

test('the individual opening balance converts current-cutoff accounts to the principal currency',()=>{
  const opening=context.singleBankOpening;
  const original=structuredClone(context.S);
  try{
    Object.assign(context.S,{ref:today});
    context.CONS={bankLookups:new Map()};
    context.S.data.BCO={at:'2026-12-16',rows:[{m:5000,c:'CLP'}]};
    assert.ok(Number.isNaN(opening('CLP').value));
    assert.equal(opening('CLP').needsBank,true);
    const key=JSON.stringify(['chile',today]);
    context.CONS.bankLookups.set(key,{source:{at:today,rows:[
      {m:500,c:'CLP'},{m:2,c:'USD'},{m:1628,c:'ARS'}
    ]}});
    assert.equal(opening('CLP').value,3500);
    assert.equal(opening('CLP').needsBank,false);
  }finally{Object.assign(context.S,original);delete context.S.ref}
});

test('consolidated flow converts all projected sources and adjusted opening balances',()=>{
  Object.assign(context,{
    bucket:()=> 'D',fd:date=>date,isIn:cat=>cat==='Cheques en cartera',
    excludedDocuments:state=>state.excludedDocuments||[],documentKey:row=>row.id,
    SRC:Object.fromEntries(['CLI','PRV','CHP','CHT'].map(key=>[key,{n:key}]))
  });
  Object.assign(context.S,{ref:today,incChq:false});
  const row=(s,cat,m,extra={})=>({s,id:s+cat,cat,m,c:'CLP',f:today,...extra});
  const account=row('BCO','Banco Chile',10000,{account:'Cuenta CLP',company:'Empresa chilena',bank:'Banco Chile'});
  const adjustedKey=context.bankAccountKey(account);
  const state={data:{
    BCO:{at:today,rows:[account,row('BCO','Banco USD',3,{c:'USD',bank:'Banco USD'}),
      row('BCO','Cuenta dólares en moneda principal',5000,{c:'',accountCurrency:'USD',balanceInPrincipal:true,secondaryAmount:30})]},
    CHP:{rows:[row('CHP','Cheques emitidos',-3000),row('CHP','Conciliado',-9000,{conciliado:true})]},
    CHT:{rows:[row('CHT','Cheques en cartera',4000,{e:'En Cartera'}),row('CHT','Endosado',9000,{e:'Endosado'})]},
    PRE:{rows:[row('PRE','Préstamos',-1000)]},LEA:{rows:[row('LEA','Leasing',-2000)]},
    ARCA:{rows:[row('ARCA','Plan de pagos ARCA',-5,{c:'USD'})]}
  },bankOverrides:{[today]:{[adjustedKey]:20000}}};
  const flow=context.consolidatedCompanyFlow({state,company:context.AUTH.company},['D']);
  assert.equal(flow.cells.D.opening,28);
  assert.equal(flow.cells.D.in,4);
  assert.equal(flow.cells.D.out,-11);
  assert.equal(flow.cells.D.closing,21);
  assert.equal(flow.banks[0].conversion.source,20000);
  assert.equal(flow.movements.length,5);
  assert.equal(flow.needsQuote,false);
  state.dollarQuote={source:'manual',rate:2000,currency:'CLP'};
  assert.equal(context.consolidatedCompanyFlow({state,company:context.AUTH.company},['D']).opening,15.5);
  state.data.BCO.at='2026-12-16';
  const stale=context.consolidatedCompanyFlow({state,company:context.AUTH.company},['D']);
  assert.ok(Number.isNaN(stale.cells.D.closing));
  assert.equal(stale.cells.D.in,2);
});
