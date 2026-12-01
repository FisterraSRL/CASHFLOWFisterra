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
    S:state,CONS:{key:''},AUTH:{mode:'shared'},SHARED:{enabled:true,sources:{CLI:{filters:{}},CHT:{filters:{}}}},
    REPORT_STATE:{CLI:{filters:{}},CHT:{filters:{}}},location:{protocol:'https:'},D:d=>new Date(d),iso:d=>d.toISOString().slice(0,10),
    reportToday:()=>date,fd:d=>d,missingFx:()=>[],ensureDateChanges(){},renderAll(){},renderDat(){},save(){},workspaceHeaders:()=>({}),
    SRC:{CLI:{n:'Clientes'},PRV:{n:'Proveedores'},CHP:{n:'Cheques propios'},CHT:{n:'Cheques de terceros'}},AbortSignal,
    bucket:()=> 'ATR',isIn:()=>true,
    fetch:async()=>({ok:true,json:async()=>result})
  });
  vm.runInContext([
    chunk('function documentKey(', 'function excludeDocuments('),
    chunk('function incobrableKey(', 'function allMovs('),
    chunk('function canMoveDate(', 'function dateChangeKey('),
    chunk('function dateChangeKey(', 'function recordDateChange('),
    chunk('function consolidatedCompanyFlow(', 'async function loadConsolidated('),
    chunk('async function obtainReport(', 'function apiSection(')
  ].join('\n'),context);
  return {context,update:(source,rows)=>{result={source,date,rows};return context.obtainReport(source)}};
}

test('API refresh keeps a legacy mark on the same invoice despite changes to its row ID and date',async()=>{
  const state={ref:date,data:{CLI:{rows:[invoice]},CHT:{rows:[]}},inc:{[invoice.id]:true},ovr:{[invoice.id]:date}};
  const {context,update}=loadApp(state);
  const moved={...invoice,asientoItemId:'42',id:'CLI-new',f:'2026-12-05',m:80};
  const other={...invoice,asientoItemId:43};
  assert.equal((await update('CLI',[other,moved])).status,'updated');
  assert.equal(context.ov(moved).inc,true);
  assert.equal(context.ov(other).inc,undefined);
  assert.equal(state.ovr[invoice.id],undefined);
  const workspace={company:{id:'A',name:'Empresa A'},state};
  assert.equal(context.consolidatedCompanyFlow(workspace,['ATR']).cells.ATR.in,100);
  context.setIncobrables([moved],false);
  assert.equal(context.ov(moved).inc,undefined);
  assert.equal(context.consolidatedCompanyFlow(workspace,['ATR']).cells.ATR.in,180);
});

test('third-party check stays marked when it returns in a later report with a different account',async()=>{
  const state={data:{CLI:{rows:[]},CHT:{rows:[cheque]}},inc:{}};
  const {context,update}=loadApp(state);
  context.setIncobrables([cheque],true);
  const other={...cheque,id:'CHT-other',bank:'Banco B'};
  await update('CHT',[other]);
  const returned={...cheque,id:'CHT-returned',account:'Depósitos pendientes',e:'Cheque Depositado'};
  await update('CHT',[other,returned]);
  assert.equal(context.ov(returned).inc,true);
  assert.equal(context.ov(other).inc,undefined);
  const migrated=splitLegacy({version:1,state},{code:'A',name:'Empresa A'});
  assert.equal(Object.keys(migrated.payload.state.inc).length,1);
  const foreign=splitLegacy({version:1,state:{...state,data:{CHT:{rows:[{...other,company:'Empresa B'}]}}}},{code:'B',name:'Empresa B'});
  assert.equal(Object.keys(foreign.payload.state.inc).length,0);
});
