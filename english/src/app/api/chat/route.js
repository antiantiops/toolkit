import {after,NextResponse} from 'next/server';
import {createHash} from 'node:crypto';
import {currentUser} from '../me/auth';
import {generate} from './generate';
import {readJob,createJob,writeJob,history} from './jobs';
import {normalizeTargetLang} from '../../../lib/lookup/languages.mjs';
export const dynamic='force-dynamic';
const MAX_TEXT=250000,MAX_IMAGE=4*1024*1024,MAX_BASE64=4*Math.ceil(MAX_IMAGE/3),MAX_BODY=MAX_TEXT+MAX_BASE64+32;
function validImage(image){
 if(typeof image!=='string'||image.length>MAX_BASE64+32)return false;
 const prefix=/^data:image\/(jpeg|png|webp);base64,/.exec(image);
 if(!prefix)return false;
 const base64=image.slice(prefix[0].length);
 const bytes=Buffer.from(base64,'base64');
 if(bytes.length>MAX_IMAGE||bytes.toString('base64')!==base64)return false;
 if(prefix[1]==='jpeg')return bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217;
 if(prefix[1]==='png')return bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
 return bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
}
const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(request){const user=currentUser(request);if(!user)return reply({error:'Phiên đăng nhập hết hạn. Tải lại trang để đăng nhập.'},401);const searchParams=new URL(request.url).searchParams;if(searchParams.get('history')==='1'){const locale=normalizeTargetLang(searchParams.get('targetLang'));if(!locale)return reply({error:'Invalid targetLang'},400);return reply({messages:history(user.id,locale),retentionDays:7});}const id=searchParams.get('jobId');if(!validId(id))return reply({error:'Mã chat không hợp lệ'},400);const job=readJob(user.id,id);if(!job)return reply({error:'Không tìm thấy chat hoặc đã hết hạn. Gửi lại câu hỏi.'},404);const {digest,...publicJob}=job;return reply(publicJob);}
export async function POST(request){const user=currentUser(request);if(!user)return reply({error:'Phiên đăng nhập hết hạn. Tải lại trang để đăng nhập.'},401);const origin=request.headers.get('origin');if(origin&&origin!=='https://english.nimtechnology.com')return reply({error:'Invalid origin'},403);
 try {
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY))return reply({error:'Nội dung quá dài'},413);
 if(!request.body)return reply({error:'Nội dung chat không hợp lệ'},400);
 const reader=request.body.getReader(),chunks=[];
 let size=0;
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){void reader.cancel().catch(()=>{});return reply({error:'Nội dung quá dài'},413);}chunks.push(value);}
 let body;
 try{body=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));}catch{return reply({error:'Nội dung chat không hợp lệ'},400);}
 if(!body||typeof body!=='object')return reply({error:'Nội dung chat không hợp lệ'},400);
 const {messages,context,requestId,image}=body;
 const targetLang=normalizeTargetLang(body.targetLang);
 if(size-(typeof image==='string'?Buffer.byteLength(image):0)>MAX_TEXT)return reply({error:'Nội dung quá dài'},413);
 if(!targetLang||!validId(requestId)||!Array.isArray(messages)||!messages.length||messages.length>12||messages.some(m=>!m||!['user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.trim()||m.content.length>(m.role==='assistant'?16000:4000))||!context||typeof context!=='object'||JSON.stringify(context).length>50000||messages.at(-1).role!=='user'||(image!==undefined&&!validImage(image)))return reply({error:'Nội dung chat hoặc ảnh không hợp lệ'},400);
 const digest=createHash('sha256').update(JSON.stringify({messages,context,targetLang,image})).digest('hex');const {job,fresh}=createJob(user.id,requestId,digest);if(!job)return reply({error:'Chat đã hết hạn. Gửi lại câu hỏi.'},410);if(job.digest!==digest)return reply({error:'Mã chat đã được dùng cho câu hỏi khác'},409);
 if(fresh)after(async()=>{const started=Date.now();console.info('[lesson-chat]',requestId,'started');try{const response=await generate(request,{messages,context,targetLang,image});const data=await response.json();writeJob(user.id,{...job,targetLang,status:response.ok?'completed':'failed',question:messages.filter(m=>m.role==='user').at(-1).content,...data});console.info('[lesson-chat]',requestId,response.ok?'completed':'failed','elapsedMs',Date.now()-started);}catch{writeJob(user.id,{...job,targetLang,status:'failed',error:'AI chưa trả lời được. Gửi lại câu hỏi để thử mới.'});console.error('[lesson-chat]',requestId,'failed','elapsedMs',Date.now()-started);}});
 return reply({jobId:requestId,status:job.status},202);
 }catch{return reply({error:'Không khởi tạo được chat. Thử lại với cùng mã tác vụ.'},503);}}
