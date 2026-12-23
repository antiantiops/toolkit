import {chromium} from '/usr/local/lib/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
const base=process.env.TEST_URL||'http://127.0.0.1:3099';
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
try{
 const p=await b.newPage({viewport:{width:390,height:844}});let posts=[];
 await p.route('**/api/chat**',async route=>{const req=route.request();if(req.url().includes('history='))return route.fulfill({json:{messages:[]}});if(req.url().includes('chat-words'))return route.fulfill({json:{enabled:true}});if(req.method()==='POST'){const body=req.postDataJSON();posts.push(body);if(posts.length===1)return route.fulfill({status:400,json:{error:'retry'}});if(posts.length===2)return route.fulfill({status:413,json:{error:'too large'}});assert.equal(posts.length,3);return route.fulfill({status:202,json:{status:'running',jobId:body.requestId}});}return route.fulfill({json:{status:'completed',answer:'Mock answer'}});});
 await p.goto(base);await p.locator('#lesson-chat-toggle').click();const panel=p.locator('#lesson-chat-panel');await panel.waitFor({state:'visible'});
 const jpeg=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=2;c.height=2;const x=c.getContext('2d');x.fillStyle='#3467aa';x.fillRect(0,0,2,2);const raw=atob(c.toDataURL('image/jpeg').split(',')[1]);return Array.from(raw,c=>c.charCodeAt(0));});jpeg.push(0x00,0x01,0x02);
 const file=Buffer.from(jpeg);assert.equal(file.at(-3),0);const fixture={name:'photo.jpg',mimeType:'image/jpeg',buffer:file};
 const input=panel.locator('input[type=file]').first();await input.setInputFiles(fixture);
 const photo=panel.locator('form img');await photo.waitFor();
 const box=panel.getByRole('textbox',{name:'Câu hỏi cho AI'});
 const send=panel.getByRole('button',{name:'Gửi',exact:true});
 const captions=['Con gấu bông gọi là gì?', 'Con gấu bông đó gọi là gì?', 'Tên tiếng Anh của nó là gì?'];
 for(const [i,status] of [400,413,202].entries()) {
   await box.fill(captions[i]);await send.click();
   if(status===202) await panel.getByText('Mock answer').waitFor();
   else {
     await panel.getByRole('alert').filter({hasText:`HTTP ${status}`}).waitFor();
     await photo.waitFor();assert.equal(await box.inputValue(),captions[i]);
   }
   assert.equal(await p.evaluate(()=>sessionStorage.getItem('lesson-chat-pending-v1')),null);
   assert.equal(posts.length,i+1);
   const body=posts[i];assert.equal(body.targetLang,'vi');assert.equal(body.messages.at(-1).content,captions[i]);
   assert.match(body.image,/^data:image\/jpeg;base64,/);
   assert.equal(Buffer.from(body.image.split(',')[1],'base64').subarray(-2).toString('hex'),'ffd9');
   assert.equal(body.image,posts[0].image);
 }
 assert.equal(new Set(posts.map(post=>post.requestId)).size,3);
 assert.equal(await box.inputValue(),'');assert.equal(await photo.count(),0);
 console.log('PASS JPEG, 400/413 draft, attachment, pending, edited retries, completion');
}finally{await b.close();}
