import {chromium} from '/app/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';

const words=[
  {word:'Jeopardize',meaning:'gây nguy hiểm',definition:'To put something at risk.',definitionVietnamese:'Đặt điều gì đó vào tình thế nguy hiểm.'},
  {word:'Risk',meaning:'rủi ro',definition:'The possibility of loss or harm.',definitionVietnamese:'Khả năng xảy ra tổn thất hoặc nguy hại.'},
];
const base=process.env.TEST_URL||'http://localhost:3097';
const browser=await chromium.launch({executablePath:'/root/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
try {
  for(const viewport of [{width:390,height:844},{width:1280,height:900}]) {
    const page=await browser.newPage({viewport});
    await page.route('**/api/session?*',route=>route.fulfill({json:{session:{words},next:null}}));
    await page.route('**/api/game-memory',route=>route.fulfill({json:{memory:{}}}));
    await page.goto(`${base}/games`);
    await page.getByRole('button',{name:'Bắt đầu chuyến đi'}).click();
    await page.getByRole('button',{name:'Chưa nhớ, xem đáp án'}).click();
    await page.getByRole('button',{name:'Luyện lại từ này · 5 lượt'}).click();
    for(let round=1;round<=5;round++) {
      const answer=await page.locator('.repair-ghost').innerText();
      await page.locator('#repair-answer').fill(answer);
      await page.getByRole('button',{name:`Xác nhận lượt ${round}/5`}).click();
    }
    const station=page.locator('[data-repair-audio]');
    await station.waitFor();
    assert.equal(await station.getByRole('button',{name:'Nghe định nghĩa tiếng Anh'}).count(),1);
    assert.equal(await station.getByRole('button',{name:'Nghe định nghĩa tiếng Việt'}).count(),1);
    if(process.env.SCREENSHOT_DIR) {
      await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});
      const tag=`${viewport.width}x${viewport.height}`;
      await page.screenshot({path:join(process.env.SCREENSHOT_DIR,`game-optional-audio-${tag}.png`)});
      await station.screenshot({path:join(process.env.SCREENSHOT_DIR,`game-optional-audio-station-${tag}.png`)});
    }
    await station.getByRole('button',{name:'Tiếp tục'}).click();
    await station.waitFor({state:'hidden'});
    assert.equal(await page.locator('h1').innerText(),'Risk');
    console.log(`PASS optional audio skipped at Trạm nghe (${viewport.width}x${viewport.height})`);
    await page.close();
  }
} finally { await browser.close(); }
