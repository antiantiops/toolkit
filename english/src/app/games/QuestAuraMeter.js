"use client";
import {useEffect,useRef,useState} from 'react';

const STAGES=[
  {level:1,label:'Khởi động'},
  {level:2,label:'Tự nhớ'},
  {level:3,label:'Về đích'},
];
const VENDOR_URL='/vendor/aura-clash/meter.js';
const SHADOW_PATCH_ATTR='data-quest-aura-patch';
let moduleLoad;

function stageFromMode(mode){
  if(mode==='recall')return STAGES[1];
  if(mode==='usage')return STAGES[2];
  return STAGES[0];
}

function clampEnergy(energy){
  const n=Number(energy);
  if(!Number.isFinite(n))return 0;
  return Math.max(0,Math.min(100,n));
}

function levelFromEnergy(value){
  if(value>=99.8)return 3;
  if(value>=66.6)return 2;
  if(value>=33.3)return 1;
  return 0;
}

function hideVendorNumbers(el){
  const root=el?.shadowRoot;
  if(!root||root.querySelector(`style[${SHADOW_PATCH_ATTR}]`))return;
  const style=document.createElement('style');
  style.setAttribute(SHADOW_PATCH_ATTR,'');
  style.textContent='.meter .num{display:none!important}';
  root.appendChild(style);
}

function hasWebGL2(){
  try{
    const canvas=document.createElement('canvas');
    const gl=canvas.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  }catch{
    return false;
  }
}

function loadAuraMeter(){
  if(typeof window==='undefined')return Promise.resolve(false);
  if(window.customElements?.get('aura-meter')){
    if(window.AuraClash){
      window.AuraClash.muted=true;
      window.AuraClash.setTheme('dark');
    }
    return Promise.resolve(true);
  }
  moduleLoad??=import(/* webpackIgnore: true */ VENDOR_URL)
    .then(()=>{
      if(window.AuraClash){
        window.AuraClash.muted=true;
        window.AuraClash.setTheme('dark');
      }
      return Boolean(window.customElements?.get('aura-meter'));
    })
    .catch(()=>{
      moduleLoad=null;
      return false;
    });
  return moduleLoad;
}

export default function QuestAuraMeter({mode,energy=0}){
  const charge=clampEnergy(energy);
  const stage=charge>=99.8?STAGES[2]:stageFromMode(mode);
  const chargePct=Math.round(charge);
  const chargeLevel=levelFromEnergy(charge);
  const [reduced,setReduced]=useState(true);
  const [ready,setReady]=useState(false);
  const meterRef=useRef(null);

  useEffect(()=>{
    const mq=window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync=()=>setReduced(mq.matches);
    sync();
    mq.addEventListener('change',sync);
    return()=>mq.removeEventListener('change',sync);
  },[]);

  useEffect(()=>{
    if(reduced){
      setReady(false);
      return;
    }
    if(!hasWebGL2()){
      setReady(false);
      return;
    }
    let alive=true;
    loadAuraMeter().then(ok=>{if(alive)setReady(ok);});
    return()=>{alive=false;};
  },[reduced]);

  useEffect(()=>{
    const el=meterRef.current;
    if(!ready||reduced||!el)return;
    if(window.AuraClash){
      window.AuraClash.muted=true;
      window.AuraClash.setTheme('dark');
    }
    hideVendorNumbers(el);
    el.value=charge;
  },[ready,reduced,charge]);

  const showAura=ready&&!reduced;
  const lvLabel=chargeLevel===3?'LV.3 MAX!':`LV.${chargeLevel}`;
  const labels=(
    <ol className={`quest-aura-labels ${showAura?'is-overlay':'is-fallback'}`} aria-label="Các chặng chơi">
      {STAGES.map(s=>{
        const current=s.level===stage.level;
        const done=s.level<stage.level;
        return(
          <li
            key={s.label}
            className={current?'is-current':done?'is-done':''}
            aria-current={current?'step':undefined}
          >
            <span>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );

  return(
    <div
      className={`quest-aura ${showAura?'is-aura':'is-fallback'} lv-${chargeLevel}`}
      role="group"
      aria-label={`Thanh năng lượng Aura: ${chargePct}%, cấp ${chargeLevel} trên 3, chặng ${stage.label}`}
    >
      <div className="quest-aura-stage">
        {showAura?(
          <div className="quest-aura-viewport">
            <div className="quest-aura-host" aria-hidden="true" inert>
              <aura-meter ref={meterRef} />
            </div>
            {labels}
          </div>
        ):(
          <div className="quest-aura-fallback">
            <div key={chargeLevel} className={`quest-aura-fallback-lv${!reduced&&chargeLevel>0?' is-pulse':''}`} aria-hidden="true">{lvLabel}</div>
            <div className="quest-aura-fallback-pill">
              <div className={`quest-aura-fallback-fill lv-${chargeLevel}`} style={{width:`${charge}%`}} aria-hidden="true" />
              <i className="quest-aura-seg" style={{left:'33.33%'}} aria-hidden="true" />
              <i className="quest-aura-seg" style={{left:'66.66%'}} aria-hidden="true" />
              {labels}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
