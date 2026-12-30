const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

(async()=>{
  const html=fs.readFileSync('dist/cashflow.html');
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/workspace'){res.setHeader('Content-Type','application/json');return res.end('{"mode":"local"}')}
    if(req.url==='/api/finnegans-config'||req.url.startsWith('/api/finnegans-exchange-rates?')){
      res.setHeader('Content-Type','application/json');
      const date=new URL(req.url,'http://localhost').searchParams.get('cutoff');
      return res.end(JSON.stringify(req.url.endsWith('config')?{enabled:true,sources:{}}:
        {results:[],argentina:{countryCode:'ARG',date,companies:[],quotes:[{rate:1000}]},companiesWithoutCountry:[]}));
    }
    res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(()=>WORKSPACE.mode==='local'&&rateFor('USD')===1000);
    assert.equal(await page.locator('#pTc').count(),0);
    await page.getByRole('tab',{name:'Datos y fuentes',exact:true}).click();
    await page.getByLabel('Fuente de cotización de Argentina').selectOption('manual');
    await page.getByLabel('Cotización manual de Argentina (ARS/USD)').fill('1300');
    await page.getByRole('button',{name:'Guardar cotización de Argentina',exact:true}).click();
    assert.equal(await page.evaluate(()=>rateFor('USD')),1300);
    await page.reload();
    await page.waitForFunction(()=>rateFor('USD')===1300);
    await page.getByRole('tab',{name:'Datos y fuentes',exact:true}).click();
    await page.getByLabel('Fuente de cotización de Argentina').selectOption('erp');
    await page.getByRole('button',{name:'Guardar cotización de Argentina',exact:true}).click();
    await page.waitForFunction(()=>rateFor('USD')===1000);
    await page.evaluate(()=>{
      const today=reportToday();
      for(const key of Object.keys(S.data))S.data[key]={rows:[]};
      S.saldo=100;S.saldoManualSet=true;S.saldoFecha=today;S.ref=today;
      for(const key of ['CLI','PRV','CHP','CHT'])S.data[key]={rows:[{id:key+'-1',s:key,f:today,m:key==='PRV'||key==='CHP'?-100:100,c:'ARS',p:'Prueba',cat:key==='CLI'?'Cobranza clientes':key==='PRV'?'Proveedores':key==='CHP'?'Cheques emitidos':'Cheques en cartera',e:'En Cartera'}],at:today,orig:'Prueba'};
      save();renderAll();
    });
    assert.equal(await page.locator('#sourceBanner').innerText(),'');
    await page.evaluate(()=>{S.data.BCO={rows:[{id:'BCO-1',s:'BCO',account:'CC 1',bank:'Banco A',company:'E1',m:500,c:'ARS',f:S.ref}],at:S.ref,orig:'Finnegans · API'};save();renderAll()});
    assert.equal(await page.evaluate(()=>openingBalance()),500);
    await page.evaluate(()=>{S.ref=addD(S.ref,-1);save();renderAll()});
    assert.equal(await page.evaluate(()=>openingBalance()),0);
    assert.match(await page.locator('#sourceBanner').innerText(),/proyección puede estar incompleta/);
    await page.evaluate(()=>{S.ref=reportToday();save();renderAll()});
    assert.equal(await page.evaluate(()=>openingBalance()),500);
    await page.evaluate(()=>{
      S.tc=99999;
      const accounts=S.data.BCO.rows;
      accounts[0].accountId='1';
      accounts.push(
        {id:'BCO-2',s:'BCO',account:'CC 2',accountId:'2',bank:'Banco A',company:'E1',m:1,c:'USD',f:S.ref},
        {id:'BCO-3',s:'BCO',account:'CC 3',accountId:'3',bank:'Banco B',company:'E1',m:20,c:'ARS',f:S.ref}
      );
      save();renderAll();
    });
    await page.getByRole('tab',{name:'Saldos bancarios',exact:true}).click();
    const control=page.getByLabel('Saldo manual de CC 1',{exact:true});
    await control.fill('250,25');
    await page.getByRole('button',{name:'Aplicar ajuste de CC 1',exact:true}).click();
    assert.equal(await page.evaluate(()=>openingBalance()),1270.25);
    await page.reload();
    await page.waitForFunction(()=>document.body.className==='workspace-ready'&&rateFor('USD')===1000);
    await page.getByRole('tab',{name:'Saldos bancarios',exact:true}).click();
    assert.equal(await control.inputValue(),'250,25');
    await page.evaluate(()=>{S.data.BCO.rows[0].m=600;S.data.BCO.rows[0].id='BCO-1-reconsultado';save();renderAll()});
    assert.equal(await page.evaluate(()=>openingBalance()),1270.25);
    const consolidated=await page.evaluate(()=>{
      FINNEGANS_FX.data={results:[{date:reportToday(),countryCode:'ARG',companies:[{id:'a',principalCurrency:'PES'}],quotes:[{rate:1000}]}]};
      return consolidatedCompanyFlow({company:{id:'a',name:'Empresa A'},state:S},['ATR',...periods(),'POST']).opening;
    });
    assert.ok(Math.abs(consolidated-1.27025)<1e-9);
    await page.getByRole('tab',{name:'Flujo de fondos',exact:true}).click();
    assert.deepEqual(await page.locator('#v-flu tr[data-opening-bank] td:first-child').allTextContents(),['Banco A · CC 1','Banco A · CC 2','Banco B · CC 3']);
    await page.evaluate(()=>{S.ref=addD(reportToday(),1);renderAll()});
    assert.equal(await page.evaluate(()=>openingBalance()),0);
    await page.evaluate(()=>{S.ref=reportToday();renderAll()});
    await page.getByRole('tab',{name:'Saldos bancarios',exact:true}).click();
    await control.fill('0');
    await page.getByRole('button',{name:'Aplicar ajuste de CC 1',exact:true}).click();
    assert.equal(await page.evaluate(()=>openingBalance()),1020);
    await page.getByRole('button',{name:'Usar saldo ERP de CC 1',exact:true}).click();
    assert.equal(await page.evaluate(()=>openingBalance()),1620);
    await page.evaluate(()=>{S.data.CLI.orig='Excel · clientes.xlsx';renderAll()});
    assert.match(await page.locator('#sourceBanner').innerText(),/proyección puede estar incompleta/);
    assert.match(await page.locator('#sub').innerText(),/Excel de Clientes cargado/);
    await page.evaluate(()=>{S.data.CLI.orig='Prueba';renderAll()});
    await page.evaluate(()=>{S.data.PRV.at=addD(reportToday(),-1);save();renderAll()});
    assert.match(await page.locator('#sourceBanner').innerText(),/distintas fechas/);
    await page.locator('#sourceDetails').click();
    assert.match(await page.locator('#v-dat').innerText(),/Las fuentes del flujo tienen fechas diferentes/);
    assert.match(await page.locator('#v-dat').innerText(),/Proveedores: datos del/);
    await page.reload();
    await page.waitForFunction(()=>rateFor('USD')===1000);
    assert.match(await page.locator('#sourceBanner').innerText(),/distintas fechas/);
    await page.evaluate(()=>{S.data.PRV.at=reportToday();S.data.CHT={rows:[],lastCheck:{status:'empty',at:reportToday()}};save();renderAll()});
    assert.equal(await page.locator('#sourceBanner').innerText(),'');
    await page.evaluate(()=>{S.data.CLI.lastCheck={status:'error',at:reportToday()};save();renderAll()});
    assert.match(await page.locator('#sourceBanner').innerText(),/proyección puede estar incompleta/);
    await page.reload();
    assert.equal(await page.evaluate(()=>S.data.CLI.lastCheck.status),'error');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({sameDateClean:true,excelUploadNotMisidentifiedAsSnapshot:true,mixedDateWarning:true,confirmedEmptyAccepted:true,failedRefreshWarning:true,persistsAfterReload:true,noPageErrors:true}));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
