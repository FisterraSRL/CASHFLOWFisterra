'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {sessionCookie,logoutCookies,cookieToken}=require('../../lib/auth-session.cjs');

(async()=>{
  const html=fs.readFileSync('dist/cashflow.html','utf8');
  const app='https://cashflow.test',erp='https://erp.test';
  const company={id:'1',name:'Fisterra',code:'EMPRE01'};
  const session={mode:'users',authenticated:true,user:{id:'1',name:'Tesorería',role:'user'},company,companies:[company]};
  let acceptEmbedded=false;
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--test-third-party-cookie-phaseout']});
  try{
    const context=await browser.newContext();
    await context.route(erp+'/**',route=>route.fulfill({contentType:'text/html',body:`<iframe title="Cashflow" src="${app}/"></iframe>`}));
    await context.route(app+'/**',async route=>{
      const request=route.request(),pathname=new URL(request.url()).pathname;
      const req={headers:{...await request.allHeaders(),'x-forwarded-proto':'https'}};
      const token=cookieToken(req);
      const json=(body,cookie)=>route.fulfill({json:body,headers:cookie?{'set-cookie':cookie}:{}});
      if(pathname==='/api/auth'){
        if(request.method()==='GET')return json(token?session:{mode:'users',authenticated:false});
        const body=request.postDataJSON();
        if(body.action==='login')return json(session,!body.embedded||acceptEmbedded?sessionCookie(body.embedded?'embedded':'direct',req,43200,body.embedded):undefined);
        if(body.action==='logout')return json({authenticated:false},logoutCookies(req,body.embedded));
      }
      if(pathname==='/api/workspace')return json({mode:'local'});
      if(pathname==='/api/finnegans-config')return json({enabled:false});
      return route.fulfill({contentType:'text/html',body:html});
    });
    const login=async page=>{
      await page.locator('#authEmail').fill('tester@example.test');
      await page.locator('#authPassword').fill('test only');
      await page.getByRole('button',{name:'Iniciar sesión'}).click();
    };
    const direct=await context.newPage();
    await direct.goto(app);
    await login(direct);
    await direct.locator('main').waitFor({state:'visible'});
    const host=await context.newPage();
    await host.goto(erp);
    const frame=host.frameLocator('iframe');
    await frame.locator('#authLoginForm').waitFor({state:'visible'});
    await login(frame);
    await frame.getByText('El navegador no guardó la sesión dentro de Finnegans.',{exact:false}).waitFor();
    assert.equal(await frame.getByRole('link',{name:'Abrir Cashflow en una pestaña nueva'}).isVisible(),true);
    assert.equal(await frame.locator('#authCompanyGate').isVisible(),false);
    acceptEmbedded=true;
    await login(frame);
    await frame.locator('main').waitFor({state:'visible'});
    await host.reload();
    await frame.locator('main').waitFor({state:'visible'});
    await frame.locator('#authLogout').click();
    await frame.locator('#authLoginForm').waitFor({state:'visible'});
    await direct.reload();
    await direct.locator('main').waitFor({state:'visible'});
    console.log('Acceso directo, sesión integrada, alternativa ante bloqueo y cierre independiente verificados.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
