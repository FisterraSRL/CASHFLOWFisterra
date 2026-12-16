const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

(async()=>{
  const html=fs.readFileSync('dist/cashflow.html');let calls=[];
  const server=http.createServer(async(req,res)=>{
    const json=(status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))};
    if(req.url==='/api/workspace')return json(200,{mode:'local'});
    if(req.url==='/api/finnegans-config')return json(200,{enabled:false,sources:{}});
    if(req.url==='/api/finnegans-date-change'){
      let text='';for await(const part of req)text+=part;const body=JSON.parse(text);calls.push(body);
      return body.source==='CLI'?json(200,{confirmed:true,source:body.source,asientoItemId:String(body.asientoItemId),date:body.date}):json(502,{error:'Finnegans no devolvió RESULTADO: OK. El cambio sigue pendiente.'});
    }
    res.writeHead(200,{'content-type':'text/html;charset=utf-8'});res.end(html);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);await page.evaluate(()=>credentialsReady);
    await page.evaluate(()=>{
      for(const k of Object.keys(S.data))S.data[k]={rows:[],orig:'Prueba'};
      S.data.CLI.rows=[{s:'CLI',id:'CLI-one',asientoItemId:1369927,f:'2026-11-20',m:1000,c:'ARS',p:'Cliente',doc:'Factura 1',cat:'Cobranza clientes'}];
      S.data.PRV.rows=[{s:'PRV',id:'PRV-one',asientoItemId:1369953,f:'2026-11-20',m:-500,c:'ARS',p:'Proveedor',doc:'Factura 2',cat:'Proveedores'}];
      FAPI.token='test.token';FAPI.expiresAt=Date.now()+3600000;
      setDate('CLI-one','2026-11-25');setDate('PRV-one','2026-11-26');
    });
    await page.locator('[data-t=dat]').click();
    assert.equal(calls.length,0);
    await page.getByRole('button',{name:'Enviar pendientes a Finnegans'}).click();
    await page.waitForFunction(()=>!DATE_SEND.busy);
    assert.equal(calls.length,2);assert.equal(calls[0].access_token,'test.token');
    assert.deepEqual(await page.evaluate(()=>[S.dateChanges['CLI|1369927'].status,S.dateChanges['PRV|1369953'].status]),['sent','pending']);
    assert.equal(await page.evaluate(()=>S.ovr['CLI-one']),'2026-11-25');
    const pending=page.getByRole('tab',{name:/^Pendientes \(/}),sent=page.getByRole('tab',{name:/^Enviadas \(/});
    const pendingPanel=page.locator('#date-change-panel-pending'),sentPanel=page.locator('#date-change-panel-sent');
    assert.equal(await pending.innerText(),'Pendientes (1)');
    assert.equal(await sent.innerText(),'Enviadas (1)');
    assert.equal(await pendingPanel.getByText('Factura 2',{exact:true}).isVisible(),true);
    assert.equal(await pendingPanel.getByText('Factura 1',{exact:true}).count(),0);
    await sent.click();
    assert.equal(await sentPanel.getByText('Factura 1',{exact:true}).isVisible(),true);
    assert.equal(await sentPanel.getByRole('button',{name:/Descartar/}).count(),0);
    assert.equal(await pendingPanel.isVisible(),false);
    await sent.press('ArrowLeft');
    assert.equal(await pending.getAttribute('aria-selected'),'true');
    await page.evaluate(()=>{const rows=S.data.CLI.rows.map(r=>({...r,id:'CLI-refreshed'}));prepareSourceReplacement('CLI');restorePendingDates('CLI',rows);S.data.CLI.rows=rows;renderAll()});
    assert.equal(await page.evaluate(()=>S.ovr['CLI-refreshed']),'2026-11-25');
    await page.evaluate(()=>setDate('CLI-refreshed','2026-11-28'));
    assert.equal(await page.evaluate(()=>S.dateChanges['CLI|1369927'].status),'pending');
    assert.equal(await page.evaluate(()=>S.dateChanges['CLI|1369927'].lastSentDate),'2026-11-25');
    await page.evaluate(()=>setDate('CLI-refreshed',null));
    assert.equal(await page.evaluate(()=>S.dateChanges['CLI|1369927'].status),'pending');
    assert.equal(await page.evaluate(()=>S.dateChanges['CLI|1369927'].date),'2026-11-20');
    await page.evaluate(()=>setDate('CLI-refreshed','2026-11-25'));
    assert.equal(await page.evaluate(()=>S.dateChanges['CLI|1369927'].status),'sent');
    await page.evaluate(()=>{
      for(let i=0;i<40;i++){
        const id=1500000+i;
        S.dateChanges['CLI|'+id]={...S.dateChanges['CLI|1369927'],asientoItemId:id,document:'Enviada '+i};
        S.dateChanges['PRV|'+id]={...S.dateChanges['PRV|1369953'],asientoItemId:id,document:'Pendiente '+i};
      }
      renderDat();
    });
    const grid=pendingPanel.locator('.date-change-grid');
    assert.equal(await grid.locator('tbody tr').count(),41);
    await page.setViewportSize({width:1280,height:1700});
    const size=await grid.evaluate(el=>({
      actual:el.clientHeight-el.querySelector('thead').offsetHeight,
      expected:el.querySelector('tbody tr').offsetHeight*30,
      overflow:el.scrollHeight>el.clientHeight
    }));
    assert.ok(size.overflow&&Math.abs(size.actual-size.expected)<=3,JSON.stringify(size));
    await grid.evaluate(el=>{el.scrollTop=160;el.dispatchEvent(new Event('scroll'))});
    await sent.click();
    assert.equal(await sentPanel.locator('.date-change-grid').evaluate(el=>el.scrollTop),0);
    await pending.click();
    assert.equal(await grid.evaluate(el=>el.scrollTop),160);
    await page.setViewportSize({width:1280,height:850});
    await page.evaluate(()=>{
      for(let i=17;i<40;i++)delete S.dateChanges['PRV|'+(1500000+i)];
      renderDat();
    });
    assert.equal(await grid.locator('tbody tr').count(),18);
    assert.equal(await grid.evaluate(el=>getComputedStyle(el).overflowY),'scroll');
    assert.equal(await grid.evaluate(el=>el.scrollHeight>el.clientHeight),true);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({manualOnly:true,exactConfirmationRequired:true,failedChangeRetained:true,sentDateSurvivesRefresh:true,newChangeRequeues:true,noPageErrors:true}));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
