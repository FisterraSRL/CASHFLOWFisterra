const fs=require('node:fs'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {normalizeReport}=require('../../lib/finnegans-reports.cjs');
(async()=>{
  const html=fs.readFileSync('dist/cashflow.html');
  const company={id:'a0000000-0000-4000-8000-000000000001',code:'EMPRE01',name:'FISTERRA SRL'};
  const second={id:'a0000000-0000-4000-8000-000000000002',code:'EMPRE02',name:'FISTERRA CHILE S.P.A.'};
  const user={id:'b0000000-0000-4000-8000-000000000001',name:'Administrador',email:'admin@example.com',role:'admin'};
  let revision=0,payload=null,quoteRequests=0,bankRequests=0;
  let batchMode=false;
  const batchRequests=[];
  const secondQuote={companyId:second.id,revision:0,quote:null};
  const server=http.createServer(async(req,res)=>{
    const json=(status,body,cookie)=>{res.writeHead(status,{'content-type':'application/json',...(cookie?{'set-cookie':cookie}:{})});res.end(JSON.stringify(body))};
    const logged=req.headers.cookie?.includes('cashflow_session=test-session'),noCompany=req.headers.cookie?.includes('cashflow_no_company=1');
    if(req.url==='/api/auth'){
      if(req.method==='GET')return json(200,logged?{mode:'users',authenticated:true,user,company:noCompany?null:company,companies:noCompany?[]:[company,second]}:{mode:'users',authenticated:false,recoveryAvailable:false});
      let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
      if(body.action==='login')return body.email===user.email&&body.password==='correct long password'?json(200,{mode:'users',authenticated:true,user,company:noCompany?null:company,companies:noCompany?[]:[company,second]},'cashflow_session=test-session; HttpOnly; Path=/'):json(401,{error:'Email o contraseña incorrectos.'});
      if(body.action==='logout')return json(200,{authenticated:false},'cashflow_session=; Max-Age=0; Path=/');
      return json(400,{error:'Acción desconocida.'});
    }
    if(req.url==='/api/workspace?dollarQuotes'){
      if(!logged)return json(401,{error:'Iniciá sesión.'});
      if(req.method==='GET')return json(200,{companies:[{companyId:company.id,revision,quote:payload?.state.dollarQuote||null},secondQuote]});
      let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
      assert.equal(body.companyId,second.id);
      assert.equal(body.revision,secondQuote.revision);
      secondQuote.revision++;secondQuote.quote=body.quote;
      return json(200,secondQuote);
    }
    if(req.url==='/api/workspace'){
      if(!logged)return json(401,{error:'Iniciá sesión.'});
      if(req.method==='GET')return json(200,{revision,payload,updatedAt:null});
      let raw='';for await(const part of req)raw+=part;const next=JSON.parse(raw);payload=next.payload;revision++;return json(200,{revision,updatedAt:new Date().toISOString()});
    }
    if(req.url==='/api/finnegans-config')return json(200,{enabled:true,sources:{CLI:{filters:{cuenta:'DEUDORES'}},PRV:{filters:{}},CHP:{filters:{}},CHT:{filters:{}},EJC:{filters:{}},EJP:{filters:{}},BCO:{filters:{}}}});
    if(req.url==='/api/finnegans-report'){
      let raw='';for await(const part of req)raw+=part;
      const query=JSON.parse(raw);
      if(batchMode){
        batchRequests.push(query);
        const attempt=batchRequests.filter(request=>request.source===query.source&&request.companyId===query.companyId).length;
        if((query.source==='CLI'&&attempt===1)||(query.refreshCompany&&query.source==='EJP'))return json(504,{error:'Tiempo de espera simulado.'});
        if(query.refreshCompany&&query.source==='PRV')return json(502,{error:'Error simulado de Proveedores.'});
        if(query.refreshCompany)return json(200,{status:'updated',count:1,date:query.fecha||'2026-12-28'});
        const date=query.fecha||new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Buenos_Aires'}).format(new Date());
        return json(200,{source:query.source,date,rows:[]});
      }
      assert.equal(query.source,'BCO');
      assert.equal(query.fecha,new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Buenos_Aires'}).format(new Date()));
      if(query.companyId===company.id)return json(200,{source:'BCO',date:query.fecha,rows:[]});
      assert.equal(query.companyId,second.id);
      bankRequests++;
      const {rows}=normalizeReport('BCO',[{EMPRESA:second.name,CUENTAID:1317,CUENTA:'Cuenta CLP',BANCO:'Banco Chile',
        MONEDACODIGO:'CLP',MONEDANOMBRE:'Pesos Chilenos',SALDOMONPRINCIPAL:2000,SALDOMONSECUNDARIA:-52390.01}],
        query.fecha,{bankCompany:{...second,currency:'CLP'}});
      return json(200,{source:'BCO',date:query.fecha,rows});
    }
    if(req.url.startsWith('/api/finnegans-exchange-rates?')){
      quoteRequests++;
      const date=new URL(req.url,'http://localhost').searchParams.get('cutoff');
      return json(200,{results:[
        {countryCode:'CHL',date,companies:[{...second,principalCurrency:'CLP'}],quotes:[{rate:10}]},
        {countryCode:'ARG',date,companies:[{...company,principalCurrency:'PES'}],quotes:[{rate:20,effectiveDate:'2000-01-01'}]}
      ],companiesWithoutCountry:[]});
    }
    if(req.url==='/api/consolidated'){
      let raw='';for await(const part of req)raw+=part;const ids=JSON.parse(raw).companyIds;
      if(ids.length!==2||ids[0]!==company.id||ids[1]!==second.id)return json(400,{error:'Selección inválida'});
      const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Buenos_Aires'}).format(new Date());
      const state=(name,saldo,cobro,pago)=>({tc:1000,fx:{CLP:2},data:{
        CLI:{rows:[{s:'CLI',id:name+'-CLI',company:name,p:'Cliente',cat:'Cobranza clientes',f:today,m:cobro,c:'ARS',principalAmount:name===second.name?cobro:cobro*2,principalCurrency:name===second.name?'CLP':'ARS',secondaryAmount:900}],at:today},
        PRV:{rows:[{s:'PRV',id:name+'-PRV',company:name,p:'Proveedor',cat:'Proveedores',f:today,m:-pago,c:'ARS',principalAmount:name===second.name?-pago:-pago*2,secondaryAmount:-900}],at:today},
        CHP:{rows:[],lastCheck:{status:'empty'}},CHT:{rows:[],lastCheck:{status:'empty'}},
        BCO:name===company.name?{at:today,rows:[{account:'CC USD',bank:'Banco de prueba',c:'USD',m:saldo}]}:{rows:[]},
        EJC:{orig:'Finnegans · API',at:today,period:{from:today.slice(0,7)+'-01',to:today},rows:[{mes:today.slice(0,7),f:today,imp:cobro,p:'Cliente',doc:'COBRO',cat:'Cobranza clientes',account:'Banco',originalCurrency:name.includes('CHILE')?'CLP':'ARS',originalAmount:cobro}],applications:[{mes:today.slice(0,7),f:today,imp:9,p:'Cliente',doc:'COBRO',appliedDoc:'FACTURA'}]},
        EJP:{orig:'Finnegans · API',at:today,period:{from:today.slice(0,7)+'-01',to:today},rows:[{mes:today.slice(0,7),f:today,imp:pago,p:'Proveedor',doc:'PAGO',cat:'Proveedores',account:'Banco',originalCurrency:name.includes('CHILE')?'CLP':'ARS',originalAmount:pago}]}}});
      return json(200,{workspaces:[{company,updatedAt:null,state:state(company.name,100,40,20)},{company:second,updatedAt:null,state:state(second.name,200,60,30)}]});
    }
    if(req.url==='/api/users')return json(200,{users:[{...user,active:true,company_ids:[company.id]}]});
    if(req.url==='/api/companies')return json(200,{companies:[{...company,active:true}]});
    res.writeHead(200,{'content-type':'text/html;charset=utf-8'});res.end(html);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('#authLoginForm').waitFor({state:'visible'});
    assert.equal(await page.locator('main').isVisible(),false);
    await page.locator('#manualGateOpen').click();
    assert.equal(await page.locator('#manualDialog').evaluate(dialog=>dialog.open),true);
    assert.match(await page.locator('#manualContent').innerText(),/Crear un usuario/);
    if(process.env.MANUAL_SCREENSHOT)await page.screenshot({path:process.env.MANUAL_SCREENSHOT});
    await page.locator('#manualClose').click();
    assert.equal(await page.locator('#manualDialog').evaluate(dialog=>dialog.open),false);
    await page.locator('#authEmail').fill(user.email);await page.locator('#authPassword').fill('wrong long password');
    await page.locator('#authShowPassword').click();assert.equal(await page.locator('#authPassword').getAttribute('type'),'text');
    await page.getByRole('button',{name:'Iniciar sesión'}).click();await page.getByText('Email o contraseña incorrectos.').waitFor();
    await page.locator('#authPassword').fill('correct long password');await page.getByRole('button',{name:'Iniciar sesión'}).click();
    await page.waitForFunction(()=>WORKSPACE.mode==='ready');assert.equal(await page.locator('main').isVisible(),true);
    assert.equal(payload.state.data.CLI.rows.length,0);
    const summary=page.getByRole('tab',{name:'Resumen',exact:true});
    assert.equal(await summary.getAttribute('aria-selected'),'true');
    await page.locator('#authUsersTab').click();
    await page.locator('#v-usr h2').waitFor();
    assert.equal(await page.locator('#authUsersTab').getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('#v-res').isVisible(),false);
    assert.match(await page.locator('#v-usr').innerText(),/admin@example.com/);
    await page.locator('#manualOpen').click();
    assert.equal(await page.locator('#manualDialog').evaluate(dialog=>dialog.open),true);
    await page.locator('#manualClose').click();
    await page.locator('nav.tabs button[data-t="dat"]').click();
    await page.locator('#report-CLI-cuenta').waitFor({state:'attached'});
    assert.equal(await page.locator('#report-CLI-cuenta').inputValue(),'DEUDORES');
    assert.equal(await page.locator('[data-filter="empresa"]').count(),0);
    assert.equal(await page.locator('#report-PRV-cuenta').count(),1);
    assert.equal(await page.locator('#report-CHP-estado').count(),1);
    assert.equal(await page.locator('#report-CHT-estado').count(),1);
    assert.equal(await page.locator('#report-EJC-cliente').count(),1);
    assert.equal(await page.locator('#report-EJP-proveedor').count(),1);
    await page.locator('#report-CLI-cuenta').locator('xpath=ancestor::details').locator('summary').click();
    await page.locator('#report-CLI-cuenta').fill('DEUDORES NUEVO');
    await page.waitForFunction(()=>WORKSPACE.revision>0&&WORKSPACE.dirty===false&&WORKSPACE.busy===false);
    assert.equal(payload.filters.CLI.cuenta,'DEUDORES NUEVO');
    const chileQuote=page.getByLabel('Fuente de cotización de FISTERRA CHILE S.P.A.',{exact:true});
    await chileQuote.selectOption('manual');
    await page.getByLabel('Cotización manual de FISTERRA CHILE S.P.A. (CLP/USD)',{exact:true}).fill('17');
    await page.getByRole('button',{name:'Guardar cotización de FISTERRA CHILE S.P.A.',exact:true}).click();
    await page.getByText('Cotización guardada.',{exact:true}).waitFor();
    assert.deepEqual(secondQuote.quote,{source:'manual',rate:17,currency:'CLP'});
    assert.equal(await page.locator('#authSwitchCompany option:checked').innerText(),company.name);
    assert.equal(await page.getByLabel('Fuente de cotización de FISTERRA SRL',{exact:true}).inputValue(),'erp');
    await page.locator('nav.tabs button[data-t="flu"]').click();
    await page.evaluate(()=>{
      S.data.CLI.rows=[{s:'CLI',id:'CLI-primary',company:AUTH.company.name,p:'Cliente moneda',cat:'Cobranza clientes',f:S.ref,m:3,c:'USD',principalAmount:170,secondaryAmount:2,doc:'Comprobante 1'}];
      S.data.BCO={at:S.ref,rows:[
        {bank:'Banco común',account:'Caja de ahorro',accountId:'1',c:'ARS',m:100},
        {bank:'Banco común',account:'Cuenta corriente',accountId:'2',c:'ARS',m:80}
      ]};
      S.tc=1000;renderAll();
    });
    assert.match(await page.locator('#v-flu tr.sec').first().innerText(),/170,00/);
    assert.doesNotMatch(await page.locator('#v-flu tr.sec').first().innerText(),/3\.000,00/);
    const flowCurrencies=page.locator('#v-flu').getByLabel('Moneda',{exact:true});
    const accounts=page.locator('#flow-detail-opening [data-opening-bank]');
    assert.equal(await accounts.count(),2);
    assert.match(await accounts.first().innerText(),/Banco común · Caja de ahorro\s+100,00/);
    await flowCurrencies.selectOption('USD');
    await page.waitForFunction(()=>FINNEGANS_FX.data?.results?.length===2);
    assert.match(await page.locator('#v-flu tr.sec').first().innerText(),/8,50/);
    assert.match(await accounts.first().innerText(),/5,00/);
    assert.match(await accounts.last().innerText(),/4,00/);
    await flowCurrencies.selectOption('principal');
    await page.getByRole('tab',{name:'Vencimientos',exact:true}).click();
    const cutoff=await page.locator('#pRef').inputValue();
    assert.match(await page.locator(`#v-ven .day[data-f="${cutoff}"]`).innerText(),/\+170,00/);
    await page.locator(`#v-ven .day[data-f="${cutoff}"]`).click();
    assert.match(await page.locator('#drawerHost').innerText(),/170,00/);
    await page.locator('#drawerHost [data-x].btn').click();
    await page.getByRole('tab',{name:'Flujo de fondos',exact:true}).click();
    await page.locator(`#v-flu [data-cons-company="${second.id}"]`).check();
    await page.getByText('Flujo de fondos consolidado').waitFor();
    assert.equal(await flowCurrencies.count(),0);
    await page.waitForFunction(()=>FINNEGANS_FX.data?.results?.length===2);
    await page.getByText('FISTERRA CHILE S.P.A. · Banco Chile · Cuenta CLP',{exact:true}).waitFor();
    assert.equal(bankRequests,1);
    const flow=await page.locator('#v-flu').innerText();
    assert.match(flow,/FISTERRA SRL/);assert.match(flow,/FISTERRA CHILE S\.P\.A\./);
    assert.match(flow,/empresas · USD/);assert.match(flow,/10,00/);
    const opening=page.getByRole('row').filter({has:page.getByText('Saldo inicial',{exact:true})});
    assert.match(await opening.innerText(),/300,00/);
    assert.equal(await page.locator('#v-flu tr[data-opening-bank]').count(),2);
    const toggleOpening=opening.getByRole('button',{name:'Saldo inicial',exact:true});
    await toggleOpening.click();
    assert.equal(await page.locator('#flow-detail-opening').isVisible(),false);
    assert.match(await opening.innerText(),/300,00/);
    await toggleOpening.click();
    assert.equal(await page.locator('#flow-detail-opening').isVisible(),true);
    const closing=page.getByRole('row').filter({has:page.getByText('Saldo final',{exact:true})});
    assert.match(await closing.innerText(),/305,00/);
    const auditIcon=closing.getByRole('button',{name:'Ver cálculo en USD · Saldo final · Total',exact:true});
    await auditIcon.hover();
    const audit=page.getByRole('tooltip');
    await audit.waitFor({state:'visible'});
    assert.match(await audit.innerText(),/CLP 60,00 ÷ 10,00 CLP\/USD = USD 6,00/);
    assert.match(await audit.innerText(),/ARS 80,00 ÷ 20,00 ARS\/USD = USD 4,00/);
    assert.match(await audit.innerText(),/saldo de origen en USD/);
    assert.match(await audit.innerText(),/CLP 2\.000,00 ÷ 10,00 CLP\/USD = USD 200,00/);
    assert.match(await audit.innerText(),/USD 305,00/);
    await auditIcon.press('Escape');
    await audit.waitFor({state:'hidden'});
    await auditIcon.blur();
    await auditIcon.focus();
    await audit.waitFor({state:'visible'});
    await auditIcon.press('Escape');
    for(const [mode,expected,formula] of [
      ['ARS0','305','CLP 60 ÷ 10 CLP/USD ≈ USD 6'],
      ['K','0,305','CLP 0,06 mil ÷ 10,00 CLP/USD ≈ USD 0,006 mil'],
      ['M','0,000305','CLP 0,00006 millones ÷ 10,00 CLP/USD ≈ USD 0,000006 millones']
    ]){
      await page.locator('#pAmounts').selectOption(mode);
      assert.equal((await closing.locator('td').last().innerText()).replace('ⓘ','').trim(),expected);
      await auditIcon.focus();
      await audit.waitFor({state:'visible'});
      assert.ok((await audit.innerText()).includes(formula));
      await auditIcon.press('Escape');
    }
    await page.locator('#pAmounts').selectOption('ARS');
    assert.equal(quoteRequests,1);
    if(process.env.CONSOLIDATED_SCREENSHOT)await page.screenshot({path:process.env.CONSOLIDATED_SCREENSHOT,fullPage:true});
    await page.locator('nav.tabs button[data-t="ven"]').click();
    await page.getByText('Vencimientos consolidados').waitFor();
    const today=await page.locator('#pRef').inputValue();
    assert.match(await page.locator(`#v-ven [data-f="${today}"]`).innerText(),/10,00/);
    assert.match(await page.locator(`#v-ven [data-f="${today}"]`).innerText(),/−5,00/);
    if(process.env.CONSOLIDATED_CALENDAR_SCREENSHOT)await page.screenshot({path:process.env.CONSOLIDATED_CALENDAR_SCREENSHOT,fullPage:true});
    await page.locator(`#v-ven [data-f="${today}"]`).click();
    const detail=await page.locator('#drawerHost').innerText();
    assert.match(detail,/FISTERRA SRL/);assert.match(detail,/FISTERRA CHILE S\.P\.A\./);
    assert.match(detail,/USD 5,00/);
    await page.locator('#drawerHost [data-x].btn').click();
    await page.evaluate(()=>{CONS.workspaces[1].state.data.CLI.rows[0].principalAmount=null;renderVen()});
    assert.match(await page.locator(`#v-ven .day[data-f="${today}"]`).innerText(),/s\/d/);
    await page.evaluate(()=>{CONS.workspaces[1].state.data.CLI.rows[0].principalAmount=60;renderVen()});
    await page.evaluate(()=>{
      const state=CONS.workspaces[1].state;
      const row=state.data.CLI.rows[0];
      state.excludedDocuments=[{key:documentKey(row),document:'Factura excluida',organization:row.p,company:row.company,category:row.cat,date:row.f,amount:row.m,currency:row.c}];
      renderVen();
    });
    const day=page.locator(`#v-ven .day[data-f="${today}"]`);
    assert.match(await day.innerText(),/\+4,00/);
    assert.doesNotMatch(await day.innerText(),/\+10,00/);
    await page.getByRole('tab',{name:'Documentos excluidos',exact:true}).click();
    assert.match(await page.locator('#v-exc').innerText(),/Factura excluida/);
    assert.equal(await page.getByRole('button',{name:'Reincorporar Factura excluida'}).count(),0);
    await page.evaluate(()=>{CONS.workspaces[1].state.excludedDocuments=[];renderVen()});
    await page.locator('nav.tabs button[data-t="eje"]').click();
    await page.getByText('Ejecutado consolidado · cobros y pagos').waitFor();
    const executed=await page.locator('#v-eje').innerText();
    assert.match(executed,/FISTERRA SRL/);assert.match(executed,/FISTERRA CHILE S\.P\.A\./);
    assert.match(executed,/\$ 160/);assert.match(executed,/−\$ 80/);assert.match(executed,/\$ 80/);
    assert.match(executed,/Aplicaciones a comprobantes \(2\)/);
    await page.locator('#v-eje details').last().locator('summary').click();
    assert.equal(await page.locator('#v-eje details').last().locator('tbody tr').count(),2);
    if(process.env.CONSOLIDATED_EXECUTED_SCREENSHOT)await page.screenshot({path:process.env.CONSOLIDATED_EXECUTED_SCREENSHOT,fullPage:true});
    await page.evaluate(()=>{CONS.workspaces[1].state.fx.CLP=0;renderExecuted()});
    assert.match(await page.locator('#v-eje').innerText(),/FALTAN COTIZACIONES/);
    await page.evaluate(()=>{CONS.workspaces[1].state.fx.CLP=2;CONS.workspaces[1].state.data.EJP.period.from=reportToday();renderExecuted()});
    assert.match(await page.locator('#v-eje').innerText(),/El neto y la cobertura se ocultan/);
    await page.evaluate(()=>{CONS.workspaces[1].state.data.EJP.period.from=reportToday().slice(0,7)+'-01';renderExecuted()});
    await page.reload();await page.locator('nav.tabs button[data-t="flu"]').waitFor({state:'visible'});
    assert.equal(await summary.getAttribute('aria-selected'),'true');
    await page.locator('nav.tabs button[data-t="flu"]').click();
    assert.equal(await page.locator(`[data-cons-company="${second.id}"]`).isVisible(),true);
    assert.equal(await page.locator(`[data-cons-company="${second.id}"]`).evaluate(input=>input.checked),true);
    await page.getByText('Flujo de fondos consolidado').waitFor();
    await page.getByRole('tab',{name:'Datos y fuentes',exact:true}).click();
    batchMode=true;
    await page.getByRole('button',{name:'Actualizar APIs de todas las empresas',exact:true}).click();
    await page.getByText(/Actualización finalizada: 5 fuente\(s\) actualizada\(s\), 7 sin registros y 2 con error/).waitFor();
    assert.equal(await page.locator('#authSwitchCompany').inputValue(),company.id);
    assert.equal(batchRequests.length,17);
    assert.deepEqual(batchRequests.slice(0,7).map(query=>query.companyId),Array(7).fill(undefined));
    assert.deepEqual(batchRequests.slice(7,14).map(query=>query.companyId),Array(7).fill(second.id));
    assert.deepEqual(batchRequests.slice(7,14).map(query=>query.source),['BCO','CLI','PRV','CHP','CHT','EJC','EJP']);
    assert.deepEqual(batchRequests.slice(14),[batchRequests[1],batchRequests[8],batchRequests[13]]);
    assert.equal(batchRequests[0].fecha,batchRequests[7].fecha);
    assert.equal(await page.getByText(/Se realizó un reintento automático\./).count(),3);
    assert.match(await page.locator('#v-dat').innerText(),/FISTERRA CHILE S\.P\.A\. · Proveedores: Error simulado/);
    const onboarding=await browser.newContext({viewport:{width:1280,height:850}});
    await onboarding.addCookies([{name:'cashflow_no_company',value:'1',url:`http://127.0.0.1:${server.address().port}`}]);
    const adminPage=await onboarding.newPage();await adminPage.goto(`http://127.0.0.1:${server.address().port}`);
    await adminPage.locator('#authEmail').fill(user.email);await adminPage.locator('#authPassword').fill('correct long password');await adminPage.getByRole('button',{name:'Iniciar sesión'}).click();
    await adminPage.locator('#authAdminGate h2').waitFor();
    assert.equal(await adminPage.locator('#authCompanySelect').isVisible(),false);
    assert.equal(await adminPage.getByRole('button',{name:'Cerrar sesión'}).isVisible(),true);
    assert.ok(await adminPage.locator('.workspace-gate-card').evaluate(el=>el.getBoundingClientRect().width)>900);
    if(process.env.AUTH_SCREENSHOT)await adminPage.screenshot({path:process.env.AUTH_SCREENSHOT,fullPage:true});
    await adminPage.setViewportSize({width:390,height:844});
    assert.equal(await adminPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await adminPage.locator('#manualGateOpen').click();
    assert.equal(await adminPage.locator('#manualDialog').evaluate(dialog=>dialog.getBoundingClientRect().width<=innerWidth),true);
    await adminPage.locator('#manualClose').click();
    assert.equal(await adminPage.getByRole('button',{name:'Editar'}).isVisible(),true);
    await onboarding.close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({loginGate:true,passwordVisibility:true,invalidLoginMessage:true,companyWorkspaceStartsEmpty:true,adminView:true,noPageErrors:true}));
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);process.exitCode=1});
