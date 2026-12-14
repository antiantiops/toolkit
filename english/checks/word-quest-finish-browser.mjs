import assert from 'node:assert/strict';
import {join} from 'node:path';
import {chromium} from '/usr/local/lib/node_modules/playwright/index.mjs';

const base = process.env.TEST_URL || 'http://127.0.0.1:3000';
const shots = process.env.QUEST_SHOTS;
const words = [
  {word:'book', meaning:'sách', example:'Read a book.'},
  {word:'pen', meaning:'bút', example:'Use a pen.'},
  {word:'desk', meaning:'bàn', example:'A desk.'},
];
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,args:['--no-sandbox',...(process.env.QUEST_WEBGL?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
try {
  const cases=[['desktop',1440,false,true,false],['mobile',390,false,!process.env.QUEST_WEBGL,true],['reduced',390,true,true,false]];
  for (const [name,width,reduced,fallback,miss] of cases) {
    const page = await browser.newPage({viewport:{width,height:844},hasTouch:width===390,reducedMotion:reduced?'reduce':'no-preference'});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(fallback) await page.route('**/vendor/aura-clash/meter.js',r=>r.abort());
    await page.route('**/api/session?*',r=>r.fulfill({json:{session:{words},next:null}}));
    await page.route('**/api/game-memory',r=>r.fulfill({json:r.request().method()==='GET'?{memory:{}}:{word:'book',debt:0,mistakes:0}}));
    await page.route('**/api/pronunciation?*',r=>r.fulfill({json:{pronunciation:null}}));
    await page.goto(`${base}/games`);
    await page.getByRole('button',{name:'Bắt đầu chuyến đi'}).click();
    await page.locator('.quest-aura').waitFor();
    const summary=page.getByText('Chuyến đi hoàn tất',{exact:true});
    const finish=page.getByRole('button',{name:'Xem kết quả',exact:true});
    if(name==='mobile'&&process.env.QUEST_WEBGL) await page.locator('.quest-aura.is-aura').waitFor();
    let attemptedWrong=false;
    for(let n=0;n<9;n++) {
      const label=await page.locator('section h1').innerText().catch(e=>{throw new Error(`${name} step ${n}: ${errors.join('; ')}\n${e.message}`);});
      if(await page.locator('#game-answer').count()) {
        const wrong=miss&&!attemptedWrong;
        attemptedWrong ||= wrong;
        await page.locator('#game-answer').fill(wrong?'wrong':words.find(w=>w.meaning===label).word);
        await page.getByRole('button',{name:'Kiểm tra',exact:true}).click();
        if(wrong){
          await page.getByRole('button',{name:'Luyện lại từ này · 5 lượt'}).click();
          await page.getByRole('button',{name:'Tạm bỏ qua phần luyện'}).click();
        }
      } else await page.getByRole('button',{name:words.find(w=>w.word===label.toLowerCase()).meaning,exact:true}).click();
      if(await finish.count()) break;
      await page.getByRole('button',{name:'Tiếp tục',exact:true}).click();
    }
    assert.equal(await finish.count(),1);
    assert.equal(await page.locator('.quest-aura-finish').count(),0);
    if(shots&&!reduced) await page.evaluate(()=>{
      const probe=new MutationObserver(()=>{
        const track=document.querySelector('.quest-aura-finish');
        if(!track)return;
        probe.disconnect();
        const animations=track.getAnimations({subtree:true});
        for(const a of animations)a.pause();
        window.questAnimations=animations;
      });
      probe.observe(document.querySelector('main'),{childList:true,subtree:true});
    });
    await finish.click();
    if(!reduced) {
      const track=page.locator('.quest-aura-finish');
      await track.waitFor();
      assert.equal(await summary.count(),0);
      assert.equal(await finish.isDisabled(),true);
      assert.equal(await page.locator('.quest-aura-labels [aria-current="step"]').innerText(),'Về đích');
      if(shots){
        await page.waitForFunction(()=>{const r=document.querySelector('.quest-aura-finish').getBoundingClientRect();return r.top>=0&&r.bottom<innerHeight-180;});
        for(const [phase,time] of [['01-start',160],['02-fill',385],['03-burst',755]]){
          await page.evaluate(t=>window.questAnimations.forEach(a=>{a.currentTime=t;}),time);
          assert.equal(await summary.count(),0);
          const opacity=await track.locator('i').evaluate(el=>Number(getComputedStyle(el).opacity));
          if(phase.endsWith('burst')) assert.match(await track.locator('.quest-aura-finish-fill').evaluate(el=>getComputedStyle(el).clipPath),/^inset\(0(?:px|%)(?: 0(?:px|%)){0,3}(?: round|\))/);
          assert(phase.endsWith('burst')?opacity>.8:opacity===0);
          await page.screenshot({path:join(shots,`${name}-${phase}.png`)});
        }
        await page.evaluate(()=>window.questAnimations.forEach(a=>a.play()));
      }
    }
    await summary.waitFor();
    assert.equal(await page.locator('.quest-aura-finish').count(),0);
    assert.equal(await page.locator('section h1').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator('main').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.deepEqual(errors,[]);
    if(shots) await page.screenshot({path:join(shots,`${name}-04-summary.png`)});
    await page.getByRole('button',{name:'Chơi lại với thứ tự mới'}).click();
    await page.locator('.quest-aura').waitFor();
    assert.equal(await page.locator('.quest-aura-finish').count(),0);
    console.log(`PASS ${name} (${await page.locator('.quest-aura').getAttribute('class')}): finish, focus, no overflow, replay`);
    await page.close();
  }
} finally { await browser.close(); }
