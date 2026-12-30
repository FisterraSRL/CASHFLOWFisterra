const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

(async()=>{
  const html=fs.readFileSync('dist/cashflow.html');
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/workspace'){res.setHeader('Content-Type','application/json');return res.end('{"mode":"local"}')}
    if(req.url==='/api/finnegans-config'){res.setHeader('Content-Type','application/json');return res.end('{"enabled":false,"sources":{}}')}
    res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.evaluate(()=>{
      for(const key of Object.keys(S.data))S.data[key]={rows:[],orig:'Prueba'};
      const f='2026-11-20';
      S.data.CLI.rows=[
        {s:'CLI',id:'CLI-with-id',asientoItemId:1369927,f,m:1000,c:'ARS',p:'Cliente mixto',doc:'Factura 1',cat:'Cobranza clientes'},
        {s:'CLI',id:'CLI-without-id',f,m:2000,c:'ARS',p:'Cliente mixto',doc:'Factura 2',cat:'Cobranza clientes'},
        {s:'CLI',id:'CLI-second-id',asientoItemId:1369928,f,m:3000,c:'ARS',p:'Cliente mixto',doc:'Factura 4',cat:'Cobranza clientes'},
        {s:'CLI',id:'CLI-third-id',asientoItemId:1369929,f,m:4000,c:'ARS',p:'Cliente mixto',doc:'Factura 5',cat:'Cobranza clientes'}
      ];
      S.data.PRV.rows=[{s:'PRV',id:'PRV-with-id',asientoItemId:1369953,f,m:-500,c:'ARS',p:'Proveedor',doc:'Factura 3',cat:'Proveedores'}];
      S.data.CHP.rows=[{s:'CHP',id:'CHP-without-id',f,m:-300,c:'ARS',p:'Cheque propio',doc:'Ch 10',cat:'Cheques emitidos'}];
      S.data.CHT.rows=[{s:'CHT',id:'CHT-without-id',f,m:400,c:'ARS',p:'Cheque tercero',doc:'Ch 20',cat:'Cheques en cartera',e:'En Cartera'}];
      S.ref='2026-11-18';S.hor=90;S.view='org';S.inc={};S.ovr={};S.excl=[];S.exp={};S.expO={
        'Cobranza clientes|Cliente mixto':true,'Proveedores|Proveedor':true,
        'Cheques emitidos|Cheque propio':true,'Cheques en cartera|Cheque tercero':true
      };
      renderAll();
    });
    await page.locator('[data-t=flu]').click();
    assert.equal(await page.locator('tr.doc input.dch[data-id]').count(),4);
    for(const id of ['CLI-without-id','CHP-without-id','CHT-without-id']){
      assert.equal(await page.locator(`tr.doc input.dch[data-id="${id}"]`).count(),0,id);
    }
    const bulk=page.getByLabel('Mover seleccionados al',{exact:true});
    assert.equal(await bulk.count(),1);
    assert.equal(await page.locator('tr.doc.tools').count(),0);
    assert.equal(await bulk.isDisabled(),true);
    const first=page.getByRole('checkbox',{name:'Seleccionar comprobante Factura 1',exact:true});
    const second=page.getByRole('checkbox',{name:'Seleccionar comprobante Factura 4',exact:true});
    const supplier=page.getByRole('checkbox',{name:'Seleccionar comprobante Factura 3',exact:true});
    await page.getByRole('checkbox',{name:'Seleccionar comprobante Factura 2',exact:true}).check();
    assert.equal(await bulk.isDisabled(),true);
    await first.check();
    await second.check();
    await supplier.check();
    await page.getByRole('button',{name:'Ocultar documentos de Proveedor',exact:true}).click();
    await bulk.fill('2026-11-25');
    assert.deepEqual(await page.evaluate(()=>({...S.ovr})),{'CLI-with-id':'2026-11-25','CLI-second-id':'2026-11-25','PRV-with-id':'2026-11-25'});
    assert.equal(await page.locator('#v-flu input[data-id="CLI-third-id"]').inputValue(),'2026-11-20');
    await page.getByRole('button',{name:'Ver documentos de Proveedor',exact:true}).click();
    assert.equal(await page.locator('#v-flu input[data-id="PRV-with-id"]').inputValue(),'2026-11-25');
    assert.equal(await page.locator('#v-flu input[data-doc-select]:checked, #v-flu input[data-ok]:checked').count(),0);
    assert.equal(await bulk.isDisabled(),true);
    await second.check();
    await supplier.check();
    await page.getByRole('button',{name:'Restablecer seleccionados',exact:true}).click();
    assert.equal(await second.isChecked(),false);
    assert.equal(await supplier.isChecked(),false);
    assert.deepEqual(await page.evaluate(()=>Object.keys(S.ovr).sort()),['CLI-with-id']);
    await page.evaluate(()=>{
      setDate('CLI-without-id','2026-11-26');
      setDate('CHP-without-id','2026-11-26');
      setDate('CHT-without-id','2026-11-26');
    });
    assert.deepEqual(await page.evaluate(()=>Object.keys(S.ovr).sort()),['CLI-with-id']);
    await page.locator('[data-t=ven]').click();
    await page.evaluate(()=>openDrawer('Prueba',allMovs(),'',{dueDetail:true}));
    assert.equal(await page.locator('#drawerHost input.dch2').count(),4);
    for(const id of ['CLI-without-id','CHP-without-id','CHT-without-id']){
      assert.equal(await page.locator(`#drawerHost input.dch2[data-id="${id}"]`).count(),0,id);
    }
    await page.getByRole('checkbox',{name:'Seleccionar Factura 3',exact:true}).check();
    await page.locator('#drawerHost input.dch2[data-id="PRV-with-id"]').fill('2026-11-27');
    assert.equal(await page.getByRole('checkbox',{name:'Seleccionar Factura 3',exact:true}).isChecked(),false);
    assert.deepEqual(await page.evaluate(()=>Object.keys(S.ovr).sort()),['CLI-with-id','PRV-with-id']);
    assert.deepEqual(await page.evaluate(()=>Object.values(S.dateChanges).map(r=>[r.source,r.asientoItemId,r.date]).sort()),[
      ['CLI',1369927,'2026-11-25'],['PRV',1369953,'2026-11-27']
    ]);
    await page.reload();
    await page.waitForFunction(()=>document.body.className==='workspace-ready');
    assert.deepEqual(await page.evaluate(()=>Object.keys(S.dateChanges).sort()),['CLI|1369927','PRV|1369953']);
    await page.evaluate(()=>{
      const rows=S.data.CLI.rows.map(r=>({...r,id:r.id==='CLI-with-id'?'CLI-new-row':r.id}));
      ensureDateChanges();prepareSourceReplacement('CLI');restorePendingDates('CLI',rows);S.data.CLI.rows=rows;save();renderAll();
    });
    assert.equal(await page.evaluate(()=>S.ovr['CLI-new-row']),'2026-11-25');
    assert.equal(await page.evaluate(()=>S.ovr['CLI-without-id']),undefined);
    await page.locator('[data-t=dat]').click();
    assert.equal(await page.getByRole('tab',{name:'Pendientes (2)',exact:true}).isVisible(),true);
    assert.equal(await page.getByRole('tab',{name:'Enviadas (0)',exact:true}).isVisible(),true);
    await page.getByRole('button',{name:'Descartar cambio de Factura 1'}).click();
    assert.deepEqual(await page.evaluate(()=>Object.keys(S.dateChanges)),['PRV|1369953']);
    assert.equal(await page.evaluate(()=>S.ovr['CLI-new-row']),undefined);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({onlyRowsWithAsientoItemIdEditable:true,bulkChangeSkipsOtherRows:true,pendingDatesSurviveReloadAndRefresh:true,discardRevertsDate:true,noPageErrors:true}));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
