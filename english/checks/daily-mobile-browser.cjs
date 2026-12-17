'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('/app/node_modules/playwright');
const base = new URL(process.env.BASE_URL), out = process.env.QA_DIR;
const day = '2026-12-17', words = ['bank-a','bank-b','bank-c','bank-d'];
const choices = ['A settled regular practice','The action of replacing one thing with another','A persistent long-term illness','Farm animals kept as an asset'];
const quiz = Array.from({length:10},(_,i) => i>=4 && i<=6 ? {version:2,kind:'bank',type:'Word Bank',prompt:`Complete sentence with ____ ${i+1}.`,directions:'Choose each option at most once.',...(i===4?{bank:words}:{})} : {version:2,kind:i<4?'definition':'grammar',type:i<4?'Vocabulary':'Grammar in Context',prompt:i===1?'Choose the best meaning of “substitution”.':`Synthetic question ${i+1}`,directions:'Choose one answer.',choices});
(async()=>{
 const browser=await chromium.launch({executablePath:'/root/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'});
 let mode='normal', posted=[];
 async function newPage(width,height,isMobile,reducedMotion="reduce"){
  const p=await browser.newPage({viewport:{width,height},isMobile,deviceScaleFactor:1,reducedMotion,serviceWorkers:'block'}); p.setDefaultTimeout(8000);
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()), method=r.request().method();
   if(u.origin!==base.origin) return r.abort();
   if(u.pathname==='/api/daily-test' && method==='POST'){
    if(u.searchParams.has('targetLang')){
     if(mode==='retry') return r.fulfill({status:503});
     if(mode==='off') return r.fulfill({json:{offDay:true,history:[]}});
     if(mode==='locked') return r.fulfill({json:{missing:['vocab']}});
     const questions= mode==='legacy' ? quiz.map((q,i)=>i===1?{type:'Grammar',prompt:'Arrange phrases',chunks:['They','went','home']}:{type:'Vocabulary',prompt:q.prompt,choices}):quiz;
     return r.fulfill({json:{attempt:{day,quiz:questions},history:[]}});
    }
    const payload=r.request().postDataJSON(); posted.push(payload);
    return r.fulfill({json:{attempt:{day,quiz,result:{score:8,answers:payload.answers}},history:[]}});
   }
   if(u.pathname.startsWith('/api/')) return r.fulfill({json:u.pathname==='/api/me'?{user:{email:'fixture@example.invalid',sub:'fixture'}}:{}});
   return ['GET','HEAD'].includes(method)?r.continue():r.abort();
  });
  await p.goto(base.href,{waitUntil:'load'});
  return p;
 }
 const filter = (p,s) => p.getByRole('dialog',{name:'Daily Test',exact:true}).locator(s);
 const open = async p=>{await p.getByRole('button',{name:'Daily Test',exact:true}).click(); return p.getByRole('dialog',{name:'Daily Test',exact:true});};
 const at = async(d,n,t=10)=>{await d.getByText(`Question ${n} / ${t}`,{exact:true}).waitFor();assert.equal(await d.locator('fieldset:visible').count(),1);};
 const button=(d,name)=>d.getByRole('button',{name,exact:true});
 const next=d=>button(d,'Next ›').click();
 const prev=d=>button(d,'‹ Previous').click();
 const jump=async(d,n,state='unanswered')=>{await button(d,'Question list').click();await button(d,`Question ${n}: ${state}`).click();await at(d,n);};
 const radio=(d,n)=>d.locator('fieldset:visible').getByRole('radio').nth(n);
 try{
  const page=await newPage(390,844,true), d=await open(page);
  await at(d,1); await radio(d,0).check();await at(d,1);await next(d);await at(d,2);await radio(d,1).check();
  await d.getByText('2 of 10 answered',{exact:true}).waitFor();
  const a=await radio(d,3).locator('..').boundingBox(), f=await filter(page,'footer:visible').boundingBox();
  assert.equal(await d.getByRole('radio').count(),4);assert.ok(a.y+a.height<=f.y && f.y+f.height<=845 && f.y+f.height>=840,JSON.stringify({a,f}));
  if(out) await page.screenshot({path:`${out}/daily-mobile-question-2.png`});
  await prev(d);await at(d,1);assert.ok(await radio(d,0).isChecked());await next(d);await at(d,2);assert.ok(await radio(d,1).isChecked());
  const help=button(d,'Test help'), list=button(d,'Question list');
  await help.focus(); await page.keyboard.press('Enter');await d.locator('aside:visible').waitFor();await list.click();await d.getByRole('navigation',{name:'Question navigation'}).waitFor();assert.equal(await d.locator('aside:visible').count(),0);
  await help.click();await d.locator('aside:visible').waitFor();assert.equal(await d.getByRole('navigation').count(),0);await help.click();
  await jump(d,5);
  const bank=d.locator('[data-mobile-bank]'), slot=d.locator('fieldset:visible [data-bank-slot]');
  const bankNode=await bank.elementHandle(), bankBox=await bank.boundingBox();
  await button(d,'bank-a').click();await slot.getByRole('button',{name:'Blank for question 5: bank-a',exact:true}).waitFor();
  assert.equal(await d.locator('[data-bank-flight]').count(),0);
  await next(d);await at(d,6);assert.ok(await button(d,'bank-a').isDisabled());
  assert.ok(await bank.evaluate((el,previous)=>el===previous,bankNode));assert.deepEqual(await bank.boundingBox(),bankBox);
  await button(d,'bank-b').click();await prev(d);await at(d,5);
  await button(d,'bank-d').click();await button(d,'Blank for question 5: bank-d').click();
  assert.equal(await slot.textContent(),'____');await button(d,'bank-a').click();
  await jump(d,10);assert.ok(await button(d,'Submit').isDisabled());await button(d,'6 unanswered · Go to first').click();await at(d,3);
  for(const i of [3,4,7,8,9,10]){if(i!==3)await jump(d,i); if(i===7)await button(d,'bank-c').click();else await radio(d,0).check();}
  await button(d,'Submit').click();await page.getByRole('button',{name:'Close results'}).waitFor();assert.deepEqual(posted,[{day,answers:[0,1,0,0,0,1,2,0,0,0]}]);
  await page.getByRole('button',{name:'Close results'}).click();await button(d,'Close test').click();await d.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Daily Test');
  mode='legacy';const small=await newPage(320,568,true), sd=await open(small);await at(sd,1);await next(sd);await at(sd,2);await button(sd,'They').click();await button(sd,'went').click();await next(sd);await prev(sd);await at(sd,2);await sd.getByText('They went',{exact:true}).waitFor();
  await jump(sd,10); const smallFooter=await sd.locator('footer:visible').boundingBox();assert.ok(smallFooter.y+smallFooter.height>=565 && smallFooter.y+smallFooter.height<=569,JSON.stringify(smallFooter));
  mode='normal';const bankSmall=await newPage(320,568,true),bsd=await open(bankSmall);await jump(bsd,5);await button(bsd,'bank-a').click();await button(bsd,'Blank for question 5: bank-a').waitFor();if(out)await bankSmall.screenshot({path:`${out}/daily-mobile-bank-320.png`});await jump(bsd,1);assert.ok(await bsd.locator('[data-mobile-bank]').evaluate(el=>el.hidden||el.inert||el.getAttribute('aria-hidden')==='true'));await button(bsd,'Close test').click();
  await jump(sd,1);const scroll=await sd.locator('fieldset:visible').evaluate(el=>[el.parentElement.clientHeight,el.parentElement.scrollHeight,el.parentElement.parentElement.scrollHeight,el.parentElement.parentElement.clientHeight]);assert.ok(scroll[1]>scroll[0] && scroll[2]===scroll[3],JSON.stringify(scroll));
  if(out) await small.screenshot({path:`${out}/daily-mobile-small.png`});
  const motion=await newPage(390,844,true,'no-preference'), md=await open(motion);
  await motion.evaluate(()=>{ const animate=Element.prototype.animate;window.wordFlights=[];Element.prototype.animate=function(frames, opts){if(this.hasAttribute('data-bank-flight'))window.wordFlights.push({word:this.textContent, frames, opts});return animate.call(this,frames,opts);}; });
  await jump(md,5);await button(md,'bank-a').click();await md.locator('[data-bank-flight]').waitFor({state:'detached'});
  await button(md,'bank-d').click();await motion.waitForFunction(()=>window.wordFlights.length===3);await md.locator('[data-bank-flight]').waitFor({state:'detached'});
  if(out)await motion.screenshot({path:`${out}/daily-mobile-bank-390.png`});
  await button(md,'Blank for question 5: bank-d').click();await motion.waitForFunction(()=>window.wordFlights.length===4);
  const flights=await motion.evaluate(()=>window.wordFlights);assert.deepEqual(flights.map(f=>f.word),['bank-a','bank-a','bank-d','bank-d']);
  for(const {frames,opts} of flights){ const offsets=frames.at(-1).transform.match(/-?[\d.]+/g).map(Number);assert.ok(Math.hypot(...offsets)>10 && opts.duration>0); }
  await next(md);await at(md,6);assert.equal(await md.locator('[data-bank-flight]').count(),0);
  await next(md);await at(md,7);assert.equal(await md.locator('[data-mobile-bank]').getAttribute('aria-hidden'),'false');
  await next(md);await at(md,8);assert.equal(await md.locator('[data-mobile-bank]').getAttribute('aria-hidden'),'true');
  mode='normal';const desk=await newPage(1024,768,false), dd=await open(desk);await dd.getByText('Answered 0/10',{exact:true}).waitFor();assert.equal(await dd.locator('fieldset:visible').count(),10);assert.ok(await button(dd,'Submit').isVisible());assert.ok(!(await button(dd,'Next ›').isVisible()));if(out)await desk.screenshot({path:`${out}/daily-desktop.png`});
  await button(sd,'Close test').click(); for(const [state,text] of [['off','No test is available today.'],['locked','Missing saved data: Vocabulary.'],['retry','Request failed (503)']]) {mode=state;await open(small);await sd.getByText(text,{exact:state!=='off'}).waitFor();assert.equal(await sd.locator('footer:visible').count(),0);if(state==='retry'){mode='normal';await button(sd,'Reload').click();await at(sd,1);} await button(sd,'Close test').click();}
  console.log('PASS 390x844, 320x568 bank, desktop 1024: fit/scroll, navigation, help/list, answer retention, bank choice/swap/clear/retention, phrase order, submit payload/result, off-day/locked/retry');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
