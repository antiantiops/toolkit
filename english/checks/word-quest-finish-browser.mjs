import assert from 'node:assert/strict';
import {chromium} from '/usr/local/lib/node_modules/playwright/index.mjs';

const base = process.env.TEST_URL || 'http://127.0.0.1:3000';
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
    await page.route('**/vendor/sakuga/button.js',r=>r.abort());
    await page.route(url=>url.origin!==new URL(base).origin,r=>r.abort());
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
    const aura=page.locator('.quest-aura');
    const native=!fallback;
    const progress=()=>page.locator('progress').evaluate(el=>[el.value,el.max]);
    const level=async n=>{
      assert.ok((await aura.getAttribute('class')).split(' ').includes(`lv-${n}`));
      if(native) assert.equal(await page.locator('aura-meter .meter').evaluate(el=>[1,2,3].find(i=>el.classList.contains(`l${i}`))??0),n);
    };
    await level(0);
    if(native) await page.locator('aura-meter .meter').evaluate(el=>{
      window.questBursts=0;
      new MutationObserver(records=>{
        const values=records.map(r=>r.oldValue).concat(el.className);
        for(let i=1;i<values.length;i++) if(!values[i-1]?.includes('rgb-hit')&&values[i]?.includes('rgb-hit')) window.questBursts++;
      }).observe(el,{attributes:true,attributeFilter:['class'],attributeOldValue:true});
    });
    for(let n=0;n<(miss?7:6);n++) {
      const label=await page.locator('section h1').innerText();
      const recall=await page.locator('#game-answer').count();
      const word=words.find(w=>(recall?w.meaning:w.word)===label);
      assert.ok(word,`${name}: ${label}`);
      if(recall){
        await page.locator('#game-answer').fill(miss&&n>=5?'wrong':word.word);
        await page.getByRole('button',{name:'Kiểm tra',exact:true}).click();
      } else await page.getByRole('button',{name:word.meaning,exact:true}).click();
      if(n===1) await level(1);
      if(n===3) await level(2);
      if(miss&&n>=5){
        await level(2);
        assert.equal(await finish.count(),0);
        await page.getByRole('button',{name:'Luyện lại từ này · 5 lượt'}).click();
        for(let i=0;i<5;i++){
          await level(2);
          await page.locator('#repair-answer').fill(i%2?word.meaning:word.word);
          await page.getByRole('button',{name:`Xác nhận lượt ${i+1}/5`}).click();
        }
      }
      if(await finish.count()) break;
      await page.getByRole('button',{name:'Tiếp tục',exact:true}).click();
    }
    await level(3);
    assert.equal(await finish.count(),1);
    assert.equal(await summary.count(),0);
    assert.deepEqual(await progress(),miss?[7,7]:[6,6]);
    assert.match(await aura.getAttribute('aria-label'),/100%/);
    assert.equal(await page.locator('.quest-aura-labels [aria-current="step"]').innerText(),'Về đích');
    const fill=page.locator(native?'aura-meter .pill .fill':'.quest-aura-fallback-fill');
    assert.equal(await fill.evaluate(el=>el.style.width),'100%');
    if(native) assert.equal(await page.evaluate(()=>window.questBursts),1);
    if(reduced) assert.equal(await page.locator('.quest-aura-fallback-lv').evaluate(el=>getComputedStyle(el).animationName),'none');
    await finish.click();
    await summary.waitFor();
    assert.equal(await aura.count(),0);
    assert.equal(await page.locator('section h1').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator('main').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.deepEqual(errors,[]);
    await page.getByRole('button',{name:'Chơi lại với thứ tự mới'}).evaluate(el=>el.click());
    await page.locator('.quest-aura').waitFor();
    await page.waitForFunction(()=>document.querySelector('.quest-aura')?.classList.contains('lv-0'));
    console.log(`PASS ${name} (${await page.locator('.quest-aura').getAttribute('class')}): finish, focus, no overflow, replay`);
    await page.close();
  }
} finally { await browser.close(); }
