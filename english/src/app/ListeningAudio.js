'use client';
import ListeningPlayback from './ListeningPlayback';
import { useLanguage } from './LanguageContext';
import { useEffect,useRef,useState } from 'react';
import { transcriptParagraph } from '../lib/transcript-paragraph.mjs';
import { fetchWithRetry,parseApiResponse,formatErrorMessage } from './fetch-helper';
const formatTime=seconds=>Number.isFinite(seconds)&&seconds>=0?`${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`:'--:--';
export default function ListeningAudio({onContextChange,historyEntry,clickableText=text=>text}){
 const { targetLang } = useLanguage();
 const { t } = useLanguage();
 historyEntry = (historyEntry?.lesson?.targetLang || historyEntry?.targetLang || 'vi') === targetLang ? historyEntry : null;
 const [url,setUrl]=useState(''),[name,setName]=useState(''),[result,setResult]=useState(null),[playbackOnly,setPlaybackOnly]=useState(false),[linkInput,setLinkInput]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[stage,setStage]=useState(''),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[repeat,setRepeat]=useState(false),[speed,setSpeed]=useState(.8),[duration,setDuration]=useState(0);
 const [paragraphView,setParagraphView]=useState(false);
 const audio=useRef(null),objectUrl=useRef(''),version=useRef(0),panel=useRef(null),fileInput=useRef(null);
 useEffect(()=>{let dead=false;(async()=>{try{const d=historyEntry?{session:{listening:historyEntry.lesson}}:await parseApiResponse(await fetch('/api/session?type=listening&targetLang='+encodeURIComponent(targetLang),{cache:'no-store'}));const saved=d.session?.listening;if(!dead&&saved?.audio&&(saved?.result||saved?.playbackOnly)){setResult(saved.result||null);setPlaybackOnly(!!saved.playbackOnly&&!saved.result);setName(saved.audio.name);setUrl('/api/listening-audio/file?targetLang='+encodeURIComponent(targetLang)+(historyEntry?'&history='+encodeURIComponent(historyEntry.id):''));}}catch{}})();return()=>{dead=true;version.current++;URL.revokeObjectURL(objectUrl.current);};},[]);
 const active=result?.timed ? result.segments.findIndex(s=>time>=s.start&&time<s.end): -1;
 useEffect(()=>{if(paragraphView)return;const p=panel.current,line=p?.querySelector('[aria-current="true"]');if(p&&line)p.scrollTo({top:p.scrollTop+line.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientHeight/2+line.clientHeight/2,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});},[active,paragraphView]);
 useEffect(()=>{onContextChange?.({source:'audio',name,playbackOnly,transcript:result,activeSegment:active>=0?result.segments[active]:null});},[result,name,playbackOnly,active,onContextChange]);
 const choose=async file=>{
  if(!file)return;if(!/\.(mp3|m4a|wav)$/i.test(file.name)||!file.size||file.size>25*1024*1024){setError(t('Chọn MP3, M4A hoặc WAV tối đa 25 MB'));return;}
  const token=++version.current;audio.current?.pause();URL.revokeObjectURL(objectUrl.current);objectUrl.current=URL.createObjectURL(file);setUrl(objectUrl.current);setName(file.name);setResult(null);setPlaybackOnly(false);setTime(0);setDuration(0);setBusy(true);setError('');setStage(t('Đang upload…'));
  try{
   const seconds=await new Promise((resolve,reject)=>{const probe=new Audio(objectUrl.current);const timer=setTimeout(()=>reject(new Error(t('Không đọc được thời lượng audio'))),10000);probe.onloadedmetadata=()=>{clearTimeout(timer);const d=probe.duration;probe.removeAttribute('src');probe.load();resolve(d);};probe.onerror=()=>{clearTimeout(timer);reject(new Error(t('Audio không đọc được')));};});
   if(!Number.isFinite(seconds)||seconds>900)throw new Error(t('Audio tối đa 15 phút'));setDuration(seconds);
   const body=new FormData();body.set('file',file);body.set('targetLang',targetLang);const started=await parseApiResponse(await fetchWithRetry('/api/listening-audio',{method:'POST',body,timeout:60000},0));
   const deadline=Date.now()+10*60*1000;
   while(token===version.current&&Date.now()<deadline){let response;try{response=await fetchWithRetry('/api/listening-audio?jobId='+started.jobId,{cache:'no-store',timeout:15000},2);}catch(e){if(token!==version.current)return;setStage(t('Mất kết nối tạm thời. Đang kết nối lại để lấy transcript…'));await new Promise(r=>setTimeout(r,5000));continue;}if(token!==version.current)return;const job=await parseApiResponse(response);if(job.status==='failed')throw new Error(job.error);if(job.status==='completed'){setResult(job.result);setPlaybackOnly(false);return;}setStage(job.stage==='translate'?t('Đang dịch transcript…'):t('Đang nhận dạng lời nói…'));await new Promise(r=>setTimeout(r,3000));}
   if(token===version.current)throw new Error(t('Xử lý quá lâu. Chọn file để thử lại.'));
  }catch(e){if(token===version.current)setError(formatErrorMessage(e));}finally{if(token===version.current)setBusy(false);}
 };
 const importLink=async e=>{
  e.preventDefault();const raw=linkInput.trim();if(!raw||busy)return;
  const token=++version.current;setBusy(true);setError('');setStage(t('Đang tải file audio từ link…'));
  try{
   const data=await parseApiResponse(await fetchWithRetry('/api/listening-audio/link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:raw,targetLang}),timeout:60000},0));
   if(token!==version.current)return;
   audio.current?.pause();URL.revokeObjectURL(objectUrl.current);objectUrl.current='';
   const fileUrl='/api/listening-audio/file?targetLang='+encodeURIComponent(data.targetLang||targetLang)+(data.historyId?'&history='+encodeURIComponent(data.historyId):'');
   setResult(null);setPlaybackOnly(true);setName(data.audio.name);setTime(0);setDuration(0);setUrl(fileUrl);setLinkInput('');
  }catch(err){if(token===version.current)setError(formatErrorMessage(err));}finally{if(token===version.current)setBusy(false);}
 };
 return <section className="space-y-4"><input ref={fileInput} type="file" accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav" className="hidden" onChange={e=>{choose(e.target.files?.[0]);e.target.value='';}}/><button disabled={busy} onClick={()=>fileInput.current.click()} className="min-h-48 w-full rounded-2xl border-2 border-dashed border-teal-700 bg-teal-950/20 p-6 text-center disabled:opacity-50"><span className="block text-lg font-semibold text-teal-200">{t('Thêm file nghe')}</span><span className="mt-2 block text-sm text-slate-400">{t('MP3, M4A, WAV · 25 MB · 15 phút')}<br/>{t('Phát file gốc, transcript tiếng Anh và bản dịch')}</span></button>
 <form onSubmit={importLink} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/50 p-4"><label htmlFor="listening-mp3-url" className="block text-sm font-medium text-teal-200">{t('Nhập link audio trực tiếp (chỉ phát, chưa có transcript)')}</label><p className="text-xs text-slate-400">{t('Hỗ trợ mọi link audio công khai trực tiếp (MP3, M4A, WAV, OGG, FLAC, WebM · tối đa 40 MB).')}</p><div className="flex flex-col gap-2 sm:flex-row"><input id="listening-mp3-url" type="url" inputMode="url" disabled={busy} value={linkInput} onChange={e=>setLinkInput(e.target.value)} placeholder="https://example.com/audio.mp3" className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-500 disabled:opacity-50"/><button type="submit" disabled={busy||!linkInput.trim()} className="min-h-11 shrink-0 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-600 disabled:opacity-50">{t('Tải link audio')}</button></div></form>
 {busy&&<p role="status" className="text-sm text-teal-200">{stage}</p>}{error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
 {playbackOnly&&url&&<p className="rounded-xl border border-amber-500/30 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">{t('Chế độ chỉ phát · chưa có transcript cho file nhập từ link.')}</p>}
 {result&&!result.timed&&<p className="text-xs text-slate-400">{t('Gemini trả transcript không có timestamp; vẫn phát/tua file gốc, không đồng bộ từng đoạn.')}</p>}
 <ListeningPlayback onDuration={d=>{if(Number.isFinite(d)&&d>0)setDuration(d);}} sentences={result?.segments||[]} index={active} ready={url&&result?.timed?result.segments.length:0} paragraphView={paragraphView} setParagraphView={setParagraphView} lyricsRef={panel} clickableText={clickableText} selectSentence={i=>{const t=result.segments[i].start;audio.current.currentTime=t;setTime(t);}} audio={audio} audioUrl={url} repeat={repeat} setRepeat={setRepeat} speed={speed} setSpeed={setSpeed} total={duration} elapsed={time} seek={t=>{audio.current.currentTime=t;setTime(t);}} updateTime={()=>setTime(audio.current.currentTime)} playing={playing} setPlaying={setPlaying} setError={setError} title={name}>
 <details className="border-t border-white/5 pt-3 text-sm text-slate-400"><summary className="cursor-pointer text-center">{t('Tải file & thông tin')}</summary><a href={url} download={name} className="mt-3 inline-flex min-h-11 items-center text-teal-200">{t('Tải file audio gốc')}</a></details>
 </ListeningPlayback>
 <p className="text-xs text-slate-500">{t('Timestamp từ nhận dạng lời nói theo đoạn, không đảm bảo từng câu. Transcript có thể sai khi audio nhiễu. File và transcript lưu trong lịch sử 7 ngày theo tài khoản.')}</p></section>;
}
