'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {splitLegacy}=require('../lib/company-migration.cjs');

const app=fs.readFileSync(require.resolve('../app/cashflow.src.html'),'utf8');
const date='2026-11-30';
const invoice={s:'CLI',id:'CLI-old',asientoItemId:42,company:'Empresa A',p:'Cliente A',doc:'FC 42',f:date,c:'ARS',m:100,cat:'Cobranza clientes'};
const cheque={s:'CHT',id:'CHT-old',company:'Empresa A',p:'Cliente A',doc:'Ch 42 · RC 1',chequeNumber:'42',bank:'Banco A',account:'En cartera',f:date,c:'ARS',m:100,cat:'Cheques en cartera',e:'En Cartera'};

function loadApp(state){
  const chunk=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end));
  let result;
  const context=vm.createContext({
    S:state,FLOW_SELECTED:new Set(),CONS:{key:''},AUTH:{mode:'shared'},SHARED:{enabled:true,sources:{CLI:{filters:{}},CHT:{filters:{}}}},
    REPORT_STATE:{CLI:{filters:{}},CHT:{filters:{}}},location:{protocol:'https:'},D:d=>new Date(d),iso:d=>d.toISOString().slice(0,10),
    reportToday:()=>date,quoteCutoff:()=>date,fd:d=>d,missingFx:()=>[],ensureDateChanges(){},renderAll(){},renderDat(){},save(){},workspaceHeaders:()=>({}),
    SRC:{CLI:{n:'Clientes'},PRV:{n:'Proveedores'},CHP:{n:'Cheques propios'},CHT:{n:'Cheques de terceros'}},AbortSignal,
    bucket:()=> 'ATR',isIn:()=>true,
    companyQuote:()=>({currency:'ARS',rateCurrency:'ARS',rate:1}),consolidatedUsdAmount:row=>row.m,usdConversion:row=>({usd:row.m}),
    fetch:async()=>({ok:true,json:async()=>result})
  });
  vm.runInContext([
    chunk('function documentKey(', 'function allMovs('),
    chunk('function flowDocNumber(', 'function orgTree('),
    chunk('function canMoveDate(', 'function dateChangeKey('),
    chunk('function dateChangeKey(', 'function recordDateChange('),
    chunk('function bankAccountKey(', 'function bankBalance('),
    chunk('function hasManualOpening(', 'async function loadConsolidated('),
    chunk('async function flushReportWorkspace(', 'async function updateAllApis('),
    chunk('async function obtainReport(', 'function apiSection(')
  ].join('\n'),context);
  return {context,update:(source,rows)=>{result={source,date,rows};return context.obtainReport(source)}};
}

test('only explicit exclusions affect the consolidated flow and persist when an invoice is refreshed',async()=>{
  const state={ref:date,data:{CLI:{rows:[invoice]},CHT:{rows:[]}},inc:{[invoice.id]:true},ovr:{[invoice.id]:date}};
  const {context,update}=loadApp(state);
  const moved={...invoice,asientoItemId:'42',id:'CLI-new',f:'2026-12-05',m:80};
  const other={...invoice,asientoItemId:43};
  assert.equal((await update('CLI',[other,moved])).status,'updated');
  assert.equal(state.ovr[invoice.id],undefined);
  const workspace={company:{id:'A',name:'Empresa A'},state};
  assert.equal(context.consolidatedCompanyFlow(workspace,['ATR']).cells.ATR.in,180);
  context.excludeDocuments([moved]);
  const refreshed={...moved,id:'CLI-refreshed',f:'2026-12-06',m:70};
  await update('CLI',[other,refreshed]);
  assert.equal(state.excludedDocuments.length,1);
  assert.equal(context.consolidatedCompanyFlow(workspace,['ATR']).cells.ATR.in,100);
});

test('the supplier API can replace balances in CLP without a CLP to ARS rate',async()=>{
  const state={ref:date,data:{PRV:{rows:[]}}};
  const {context,update}=loadApp(state);
  Object.assign(context,{
    AUTH:{mode:'users'},WORKSPACE:{mode:'ready'},flushWorkspaceSave:async()=>{},
    SHARED:{enabled:true,sources:{PRV:{filters:{}}}},
    REPORT_STATE:{PRV:{filters:{}}},SRC:{PRV:{n:'Proveedores'}},
    missingFx:rows=>rows.some(row=>row.c==='CLP')?['CLP']:[]
  });
  const balance={...invoice,s:'PRV',id:'PRV-CLP',c:'CLP',m:-100000,principalAmount:-100000,principalCurrency:'CLP'};
  assert.equal((await update('PRV',[balance])).status,'updated');
  assert.equal(state.data.PRV.rows[0].principalAmount,-100000);
  assert.equal((await update('PRV',[{...balance,principalAmount:null}])).status,'error');
  assert.equal(state.data.PRV.rows[0].principalAmount,-100000);
});

test('an excluded check stays excluded when it returns in a later report',async()=>{
  const state={data:{CLI:{rows:[]},CHT:{rows:[cheque]}},inc:{}};
  const {context,update}=loadApp(state);
  context.excludeDocuments([cheque]);
  const other={...cheque,id:'CHT-other',doc:'Ch 43 · RC 2',chequeNumber:'43'};
  await update('CHT',[other]);
  const returned={...cheque,id:'CHT-returned'};
  await update('CHT',[other,returned]);
  assert.equal(state.excludedDocuments[0].key,context.documentKey(returned));
  assert.notEqual(state.excludedDocuments[0].key,context.documentKey(other));
  const migrated=splitLegacy({version:1,state},{code:'A',name:'Empresa A'});
  assert.equal(migrated.payload.state.excludedDocuments.length,1);
  const foreign=splitLegacy({version:1,state:{...state,data:{CHT:{rows:[{...other,company:'Empresa B'}]}}}},{code:'B',name:'Empresa B'});
  assert.equal(foreign.payload.state.excludedDocuments.length,0);
});
