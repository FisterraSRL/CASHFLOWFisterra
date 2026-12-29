const test=require('node:test');
const assert=require('node:assert/strict');
const {reportUrl,normalizeReport}=require('../lib/finnegans-reports.cjs');
const handler=require('../api/finnegans-report.js');
const fixture=(extra={})=>({ORGANIZACION:'Cliente de prueba',DOCUMENTO:'FV - 1',FECHA:'2026-09-01',FECHAVTO:'2026-10-01',IMPORTEMONPPAL:151700,IMPORTEMONTRAN:100,MONEDA:'Dólares',EMPRESA:'Empresa de prueba',...extra});

test('stores the three reported amounts separately for customers and suppliers, including zero secondary',()=>{
  for(const source of ['CLI','PRV']){
    const sign=source==='CLI'?1:-1;
    const input=fixture({CUENTA:'Proveedores',IMPORTEMONPPAL:sign*151700,IMPORTEMONTRAN:sign*100,IMPORTEMONSECUNDARIA:0,MonedaPrincipal:'ARS',MonedaSecundaria:'USD'});
    const [row]=normalizeReport(source,[input],'2026-10-15').rows;
    assert.equal(row.principalAmount,sign*151700);
    assert.equal(row.transactionAmount,sign*100);
    assert.equal(row.secondaryAmount,0);
    assert.equal(row.principalCurrency,'ARS');
    assert.equal(row.secondaryCurrency,'USD');
    const [withoutCurrency]=normalizeReport(source,[fixture({CUENTA:'Proveedores',IMPORTEMONSECUNDARIA:sign*74})],'2026-10-15').rows;
    assert.equal(withoutCurrency.secondaryAmount,sign*74);
    assert.equal(Object.hasOwn(withoutCurrency,'secondaryCurrency'),false);
    assert.equal(Object.hasOwn(withoutCurrency,'principalCurrency'),false);
  }
});
test('customer URL uses exact report name and parameters and encodes filter values',()=>{
 const u=reportUrl('CLI',{fecha:'2026-10-15',organizacion:'A&B',empresa:'E1',cuenta:'',dimension:'ignored'},'test.token');
 assert.equal(u.origin,'https://api.finneg.com');assert.equal(u.pathname,'/api/reports/composicionSaldoCliente');
 assert.equal(u.searchParams.get('ACCESS_TOKEN'),'test.token');assert.equal(u.searchParams.get('PARAMWEBREPORT_fecha'),'2026-10-15');
 assert.equal(u.searchParams.get('PARAMWEBREPORT_organizacion'),'A&B');assert.equal(u.searchParams.get('PARAMWEBREPORT_Empresa'),'E1');
 assert.ok(!u.searchParams.has('PARAMWEBREPORT_cuenta'));assert.ok(!u.searchParams.has('PARAMWEBREPORT_dimension'));
});
test('supplier URL supports dimension, value and case-sensitive document parameter',()=>{
 const u=reportUrl('PRV',{fecha:'2026-10-15',dimension:'Centro',valor:'Valor 1',tipoDocumento:'FC'},'token');
 assert.equal(u.pathname,'/api/reports/composicionSaldoProveedor');assert.equal(u.searchParams.get('PARAMWEBREPORT_dimension'),'Centro');assert.equal(u.searchParams.get('PARAMWEBREPORT_valor'),'Valor 1');assert.equal(u.searchParams.get('PARAMWEBREPORT_TipoDocumento'),'FC');
});
test('bank URL uses the cut-off date and selected company',()=>{
 const u=reportUrl('BCO',{fecha:'2026-11-13',empresa:'E1'},'test.token');
 assert.equal(u.pathname,'/api/reports/SaldoCuentasBanco');
 assert.equal(u.searchParams.get('PARAMETER_FechaCorte'),'2026-11-13');
 assert.equal(u.searchParams.get('PARAMETER_Empresa'),'E1');
 assert.equal(u.searchParams.get('ACCESS_TOKEN'),'test.token');
 assert.equal(u.searchParams.has('PARAMWEBREPORT_fecha'),false);
 assert.equal(reportUrl('BCO',{fecha:'2026-11-13'},'token').searchParams.has('PARAMETER_Empresa'),false);
});
test('bank balances keep account, company, original currency, zero and negative balances',()=>{
 const out=normalizeReport('BCO',{rows:[
  {Empresa:'Empresa A',Banco:'Banco A',CuentaBancaria:'CC 123',Moneda:'Pesos',SaldoFinal:'1.250.000,50',FechaCorte:'2026-11-13'},
  {Empresa:'Empresa A',Banco:'Banco B',CuentaBancaria:'CC 456',Moneda:'USD',SaldoFinal:-15.25,FechaCorte:'2026-11-13'},
  {Empresa:'Empresa B',CuentaBancaria:'CC 123',Moneda:'ARS',SaldoFinal:0,FechaCorte:'2026-11-13'}
 ]},'2026-11-13');
 assert.deepEqual(out.rows.map(r=>[r.company,r.account,r.c,r.m]),[['Empresa A','CC 123','ARS',1250000.5],['Empresa A','CC 456','USD',-15.25],['Empresa B','CC 123','ARS',0]]);
 assert.equal(out.received,3);
});
test('real bank report fields derive pesos from account name and use CuentaID as identity',()=>{
 const out=normalizeReport('BCO',[{EMPRESA:'FISTERRA SRL',CUENTAID:435,CUENTA:'Banco Frances Cta Cte $',BANCO:'BBVA BANCO FRANCES S.A.',SALDOCUENTA:62262832.18},{EMPRESA:'FISTERRA SRL',CUENTAID:22,CUENTA:'Banco Patagonia Cta Cte $',BANCO:'BANCO PATAGONIA S.A.',SALDOCUENTA:48610169.63}],'2026-11-13');
 assert.deepEqual(out.rows.map(r=>[r.accountId,r.c,r.m]),[['435','ARS',62262832.18],['22','ARS',48610169.63]]);
});
test('new bank fields preserve principal and secondary balances without treating them as account currency',()=>{
 const account={EMPRESA:'FISTERRA CHILE S.P.A.',CUENTAID:1317,CUENTA:'Banco Chile CLP',BANCO:'BANCO DE CHILE ',
   MONEDAID:16,MONEDACODIGO:'CLP',MONEDANOMBRE:'Pesos Chilenos',SALDOMONSECUNDARIA:-52390.01,SALDOMONPRINCIPAL:16868952};
 const bankCompany={name:account.EMPRESA,code:'CHILE',currency:'CLP'};
 const [row,dollars,native]=normalizeReport('BCO',[account,
   {...account,CUENTAID:1318,CUENTA:'Cuenta USD',MONEDACODIGO:'DOLB',MONEDANOMBRE:'dolabillete',SALDOMONPRINCIPAL:900000},
   {...account,CUENTAID:1319,CUENTA:'Otra cuenta USD',MONEDACODIGO:null,MONEDANOMBRE:'dolabillete',SaldoMonedaCuenta:1000}
 ],'2026-12-28',{bankCompany}).rows;
 assert.deepEqual([row.c,row.m,row.accountCurrency,row.principalAmount,row.secondaryAmount,row.balanceInPrincipal],
   ['CLP',16868952,'CLP',16868952,-52390.01,true]);
 assert.deepEqual([dollars.c,dollars.m,dollars.accountCurrency],['CLP',900000,'USD']);
 assert.deepEqual([native.c,native.m,native.balanceInPrincipal],['USD',1000,false]);
 assert.equal(normalizeReport('BCO',[account],'2026-12-28').rows[0].c,'');
});
test('bank report rejects missing fields, stale dates, duplicate accounts and partial pages',()=>{
 const row={Empresa:'E1',Cuenta:'CC 1',Moneda:'ARS',Saldo:100,FechaCorte:'2026-11-13'};
 for(const bad of [{Cuenta:undefined},{Moneda:undefined},{Saldo:undefined},{Saldo:'error'},{FechaCorte:'2026-11-12'}]){
  assert.throws(()=>normalizeReport('BCO',[{...row,...bad}],'2026-11-13'),/Fila 1/);
 }
 assert.throws(()=>normalizeReport('BCO',[row,row],'2026-11-13'),/más de una vez/);
 assert.throws(()=>normalizeReport('BCO',{rows:[row],totalRecords:2},'2026-11-13'),/paginado/);
});
test('rejects unknown source, invalid date and non-string filters',()=>{
 assert.throws(()=>reportUrl('PRE',{fecha:'2026-10-15'},'token'));
 assert.throws(()=>reportUrl('CLI',{fecha:'2026-02-31'},'token'));
 assert.throws(()=>reportUrl('CLI',{fecha:'2026-10-15',empresa:{}},'token'),/empresa seleccionada/);
});
test('normalizes official field names, USD original amount, snapshot, and company',()=>{
 const out=normalizeReport('CLI',{data:{rows:[fixture()]}},'2026-10-15');const r=out.rows[0];
 assert.equal(r.m,100);assert.equal(r.c,'USD');assert.equal(r.f,'2026-10-01');assert.equal(r.company,'Empresa de prueba');assert.match(r.id,/^CLI-/);assert.equal(out.warnings.length,0);
});
test('customer and supplier API rows retain Finnegans transaction and journal item IDs only when supplied',()=>{
 for(const source of ['CLI','PRV']){
  const row=normalizeReport(source,[fixture({TRANSACCIONID:374684,ASIENTOITEMID:1369927,PROVEEDOR:'Proveedor de prueba',CUENTA:'PROVEEDORES'})],'2026-10-15').rows[0];
  assert.equal(row.transaccionId,374684);assert.equal(row.asientoItemId,1369927);
  const without=normalizeReport(source,[fixture({PROVEEDOR:'Proveedor de prueba',CUENTA:'PROVEEDORES'})],'2026-10-15').rows[0];
  assert.equal(Object.hasOwn(without,'transaccionId'),false);assert.equal(Object.hasOwn(without,'asientoItemId'),false);
 }
});
test('keeps Comprobante as the displayed invoice number without changing Documento identity',()=>{
 for(const source of ['CLI','PRV']){
  const raw=fixture({DOCUMENTO:'FCV-07 - 315',COMPROBANTE:'F-0010-00001952',PROVEEDOR:'Proveedor de prueba',CUENTA:'PROVEEDORES'});
  const r=normalizeReport(source,[raw],'2026-10-15').rows[0];
  const previous=normalizeReport(source,[{...raw,COMPROBANTE:undefined}],'2026-10-15').rows[0];
  assert.equal(r.doc,'FCV-07 - 315');assert.equal(r.comprobante,'F-0010-00001952');assert.equal(r.id,previous.id);
 }
});
test('preserves original MXN, CLP and EUR amounts for explicit conversion',()=>{
 for(const [currency,amount] of [['MXN',226775.71],['Pesos chilenos',3623063.62],['EUR',1650]]){
  const r=normalizeReport('CLI',[fixture({MONEDA:currency,IMPORTEMONTRAN:amount,IMPORTEMONPPAL:amount*20})],'2026-10-15').rows[0];
  assert.equal(r.c,currency==='Pesos chilenos'?'CLP':currency);
  assert.equal(r.m,amount);
 }
});
test('maps Finnegans Dolar Divisa to USD and preserves the original dollar amount',()=>{
 const row=normalizeReport('PRV',[fixture({PROVEEDOR:'P',CUENTA:'PROVEEDORES',MONEDA:'Dolar Divisa',IMPORTEMONPPAL:-151700,IMPORTEMONTRAN:-100})],'2026-10-15').rows[0];
 assert.equal(row.c,'USD');assert.equal(row.m,-100);
});
test('maps any Finnegans currency description containing dolar to USD for customers and suppliers',()=>{
 for(const source of ['CLI','PRV'])for(const currency of ['Dolar Billete','Dólar billete','DOLARES EN CUENTA']){
  const raw=fixture({PROVEEDOR:'Proveedor',CUENTA:'PROVEEDORES',MONEDA:currency,IMPORTEMONPPAL:151700,IMPORTEMONTRAN:100});
  const row=normalizeReport(source,[raw],'2026-10-15').rows[0];
  assert.equal(row.c,'USD');assert.equal(row.m,100);
 }
});
test('supplier FechaVto takes priority over other date aliases, and signs are preserved',()=>{
 const f=fixture({PROVEEDOR:'Proveedor de prueba',ORGANIZACION:undefined,CUENTA:'PROVEEDORES',MONEDA:'Pesos',IMPORTEMONPPAL:-500,FechaVencimientoActual:'2026-10-10'});
 const r=normalizeReport('PRV',[f],'2026-10-15').rows[0];assert.equal(r.f,'2026-10-01');assert.equal(r.m,-500);assert.equal(r.cat,'Proveedores');
 const credit=normalizeReport('PRV',[{...f,IMPORTEMONPPAL:300}],'2026-10-15').rows[0];assert.equal(credit.m,300);
});

test('Fecha and FechaVto are dates while Vencimiento and Venc. preserve text',()=>{
 for(const source of ['CLI','PRV'])for(const field of ['Vencimiento','Venc.']){
  const f=fixture({PROVEEDOR:'Proveedor de prueba',CUENTA:'PROVEEDORES',
   FECHA:'15/09/2026',FECHAVTO:'20/10/2026',FechaComprobante:'invalid alias',
   FechaVencimientoActual:'not a date',[field]:'A vencer'});
  const r=normalizeReport(source,[f],'2026-10-15').rows[0];
  assert.equal(r.fc,'2026-09-15');assert.equal(r.f,'2026-10-20');assert.equal(r.e,'A vencer');
 }
 assert.throws(()=>normalizeReport('CLI',[fixture({FECHAVTO:undefined,Vencimiento:'20/10/2026'})],'2026-10-15'),/falta vencimiento/);
 assert.throws(()=>normalizeReport('CLI',[fixture({FECHAVTO:'invalid',Vencimiento:'A vencer',FechaVencimientoActual:'2026-10-20'})],'2026-10-15'),/campo FechaVto no contiene una fecha válida/);
});

test('uses FechaCashflow before FechaVto for customer and supplier balances',()=>{
 for(const source of ['CLI','PRV']){
  const base=fixture({CUENTA:'PROVEEDORES',FECHAVTO:'31-10-2026'});
  assert.equal(normalizeReport(source,[{...base,FECHACASHFLOW:'12-11-2026'}],'2026-10-15').rows[0].f,'2026-11-12');
  for(const empty of [null,'','   '])assert.equal(normalizeReport(source,[{...base,FECHACASHFLOW:empty}],'2026-10-15').rows[0].f,'2026-10-31');
  assert.throws(()=>normalizeReport(source,[{...base,FECHACASHFLOW:'fecha inválida'}],'2026-10-15'),/campo FechaCashflow no contiene una fecha válida/);
 }
});
test('accepts Finnegans DD-MM-YYYY dates without parsing VENCIMIENTO text',async()=>{
 const payload=[fixture({FECHA:'13-08-2026',FECHAVTO:'12-09-2026',VENCIMIENTO:'Vencido 1 a 2 meses',FECHACASHFLOW:'08-10-2026'})];
 const r=await invoke(req(),async()=>new Response(JSON.stringify(payload)));
 assert.equal(r.statusCode,200);assert.equal(r.body.rows[0].fc,'2026-08-13');
 assert.equal(r.body.rows[0].f,'2026-10-08');assert.equal(r.body.rows[0].e,'Vencido 1 a 2 meses');
 for(const source of ['CLI','PRV']){
  const out=normalizeReport(source,[fixture({FECHA:'01-10-2026',FECHAVTO:'31-10-2026',CUENTA:'PROVEEDORES',VENCIMIENTO:'A vencer 0 a 1 mes'})],'2026-10-15');
  assert.equal(out.rows[0].f,'2026-10-31');assert.equal(out.rows[0].fc,'2026-10-01');
 }
 for(const FECHAVTO of ['31-02-2026','29-02-2026','12-09/2026'])assert.throws(()=>normalizeReport('CLI',[fixture({FECHAVTO})],'2026-10-15'),/campo FechaVto/);
 assert.equal(normalizeReport('CLI',[fixture({FECHAVTO:'29-02-2024'})],'2026-10-15').rows[0].f,'2024-02-29');
});
test('missing due date uses report snapshot, not browser projection date',()=>{
 const f=fixture({FECHAVTO:undefined,DiasDeMora:12});
 const out=normalizeReport('CLI',[f],'2026-10-13');assert.equal(out.rows[0].f,'2026-10-01');assert.equal(out.warnings.length,1);
});

test('supplier current-account names are classified as Proveedores while other accounts stay distinct',()=>{
 for(const [CUENTA,cat]of [['Proveedores en Cta. Cte.','Proveedores'],['Proveedores comerciales','Proveedores'],['Leasing','Leasing'],['Proveedores leasing','Leasing'],['Fondo fijo','Fondo fijo'],['Socios','Retiros de socios'],['Otras obligaciones','Otras deudas']]){
  const r=normalizeReport('PRV',[fixture({CUENTA,MONEDA:'Pesos',IMPORTEMONPPAL:-100})],'2026-10-20').rows[0];
  assert.equal(r.cat,cat);assert.equal(r.m,-100);assert.equal(r.account,CUENTA);
 }
});
test('simple terms allow inference but ambiguous multi-installment terms do not',()=>{
 const f=fixture({FECHAVTO:undefined,CondicionPago:'30 días FF'});
 assert.equal(normalizeReport('CLI',[f],'2026-10-15').rows[0].f,'2026-10-01');
 assert.throws(()=>normalizeReport('CLI',[{...f,CondicionPago:'ECHEQ 30-60-90'}],'2026-10-15'),/falta vencimiento/);
});
test('rejects partial pages and malformed response envelopes',()=>{
 assert.throws(()=>normalizeReport('CLI',{rows:[fixture()],totalRecords:2},'2026-10-15'),/paginado/);
 assert.throws(()=>normalizeReport('CLI',{rows:[fixture()],hasMore:true},'2026-10-15'),/paginado/);
 assert.throws(()=>normalizeReport('CLI',{error:'secret detail'},'2026-10-15'),/lista de comprobantes/);
 assert.deepEqual(normalizeReport('CLI',{rows:[]},'2026-10-15').rows,[]);
});
test('invalid rows fail the whole import instead of losing part of the balance',()=>{
 for(const bad of [{FECHAVTO:'2026-02-31'},{DOCUMENTO:null},{IMPORTEMONPPAL:'not a number'},{MONEDA:'CRIPTOMONEDA'},{MONEDA:'USD',IMPORTEMONTRAN:null}]){
  assert.throws(()=>normalizeReport('CLI',[fixture(),fixture(bad)],'2026-10-15'),/Fila 2/);
 }
});
test('unknown supplier currency identifies the value without importing partial balances',()=>{
 assert.throws(()=>normalizeReport('PRV',[fixture({PROVEEDOR:'P',CUENTA:'PROVEEDORES',MONEDA:'Moneda inesperada'})],'2026-10-15'),/Fila 1: la moneda "Moneda inesperada" no tiene un código reconocido/);
});
test('reads Excel-like aliases and reports zero balances and FX residuals',()=>{
 const f={Cliente:'C',Documento:'FV - 1','Fecha comprobante':'2026-09-01','Fecha de vencimiento':'2026-10-01','Importe ppal':'1.250.000,00',Moneda:'Pesos'};
 assert.equal(normalizeReport('CLI',[f],'2026-10-15').rows[0].m,1250000);
 assert.equal(normalizeReport('CLI',[{...f,'Importe ppal':0}],'2026-10-15').rows.length,0);
 const out=normalizeReport('CLI',[fixture({IMPORTEMONTRAN:0,IMPORTEMONPPAL:0.01})],'2026-10-15');assert.equal(out.rows[0].c,'ARS');assert.equal(out.warnings.length,1);
});

function req(extra={}){return {method:'POST',headers:{host:'cashflow.example',origin:'https://cashflow.example','content-type':'application/json'},body:{source:'CLI',access_token:'test.token',filters:{fecha:'2026-10-15'}},...extra}}
async function invoke(request,fetcher=()=>{throw new Error('Unexpected fetch')}){
 const old=global.fetch;global.fetch=fetcher;
 try{const res={headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v},status(v){this.statusCode=v;return this},json(v){this.body=v;return this}};await handler(request,res);return res}finally{global.fetch=old}
}
test('report proxy returns normalized movements and never persists token in results',async()=>{
 const r=await invoke(req(),async(url,options)=>{assert.equal(new URL(url).searchParams.get('ACCESS_TOKEN'),'test.token');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');return new Response(JSON.stringify([fixture()]))});
 assert.equal(r.statusCode,200);assert.equal(r.body.rows.length,1);assert.equal(r.body.date,'2026-10-15');assert.ok(!JSON.stringify(r.body).includes('test.token'));assert.equal(r.headers['Cache-Control'],'no-store, private');
});
test('proxy rejects unsafe or incomplete requests before contacting provider',async()=>{
 assert.equal((await invoke(req({method:'GET'}))).statusCode,405);
 assert.equal((await invoke(req({headers:{host:'cashflow.example',origin:'https://other.example'}}))).statusCode,403);
 assert.equal((await invoke(req({body:{source:'CLI',filters:{fecha:'2026-10-15'}}}))).statusCode,400);
 assert.equal((await invoke(req({body:{source:'PRE',access_token:'token',filters:{fecha:'2026-10-15'}}}))).statusCode,400);
});
test('provider failures are mapped and tokens remain redacted in diagnostics',async()=>{
 for(const [up,status]of [[401,401],[403,401],[400,400],[404,502],[500,502],[429,429]]){
  const r=await invoke(req(),async()=>new Response('test.token secret provider details',{status:up}));assert.equal(r.statusCode,status);assert.ok(!JSON.stringify(r.body).includes('test.token'));
 }
 assert.equal((await invoke(req(),async()=>new Response('<html>Error</html>'))).statusCode,502);
 const unknown=await invoke(req(),async()=>new Response(JSON.stringify([{unexpected:123}])));
 assert.equal(unknown.statusCode,422);
 assert.equal((await invoke(req(),async()=>{const e=new Error();e.name='TimeoutError';throw e})).statusCode,504);
});
test('invalid due dates include the actual response and masked request for diagnosis',async()=>{
 const payload=[fixture({FECHAVTO:'31-02-2026',ACCESS_TOKEN:'test.token'})];
 const r=await invoke(req(),async()=>new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json'}}));
 assert.equal(r.statusCode,422);assert.match(r.body.error,/campo FechaVto no contiene una fecha válida/);
 const d=r.body.diagnostics;assert.equal(d.status,200);assert.equal(d.method,'GET');assert.equal(d.parameters.ACCESS_TOKEN,'[OCULTO]');
 assert.equal(d.parameters.PARAMWEBREPORT_fecha,'2026-10-15');assert.match(d.url,/composicionSaldoCliente/);
 assert.equal(JSON.parse(d.responseBody)[0].FECHAVTO,'31-02-2026');assert.ok(!JSON.stringify(d).includes('test.token'));
});
test('diagnostics limit large responses and mask secret fields',()=>{
 const {reportDiagnostics}=require('../lib/finnegans-diagnostics.cjs');
 const url=reportUrl('CLI',{fecha:'2026-10-15'},'test.token');
 const body=JSON.stringify({client_secret:'do-not-show',secret_key:'also-hidden',rows:'x'.repeat(40000)});
 const d=reportDiagnostics(url,new Response(''),body,'test.token');
 assert.equal(d.responseBody.length,32768);assert.equal(d.responseTruncated,true);
 assert.ok(!d.responseBody.includes('do-not-show'));assert.ok(!d.responseBody.includes('also-hidden'));
});
