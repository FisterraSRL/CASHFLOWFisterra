'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const source=readFileSync('app/cashflow.src.html','utf8');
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
const {singleProjection,companyQuote,secondaryProjectionAmount}=context;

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

test('a single company still uses its unconverted principal amount',()=>{
  const projection=singleProjection();
  assert.equal(projection.currency,'CLP');
  assert.equal(projection.amount(context.S.data.CLI.rows[0]),123000);
});
