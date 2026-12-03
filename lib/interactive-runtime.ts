import { randomBytes } from "node:crypto";
import {
  validateInteractive,
  validatePersonalComponent,
  scopeInteractiveCSS,
} from "./interactive-validation";
import type {
  InteractiveSource,
  InteractiveStructure,
} from "./interactive-contract";
// Generated logic runs only inside a dedicated, disposable browser Worker. Never on the server or in the parent page.
export function renderInteractive(input: InteractiveSource, id: string) {
  return renderDocument(validateInteractive(input), id);
}
export function renderPersonalComponent(
  input: unknown,
  id: string,
  state: unknown,
  token: string,
  tickMs = 0,
) {
  return renderDocument(validatePersonalComponent(input), id, {
    state,
    token,
    tickMs,
  });
}
function renderDocument(
  s: InteractiveStructure,
  id: string,
  personal?: { state: unknown; token: string; tickMs: number },
) {
  const nonce = randomBytes(18).toString("base64");
  s.css = scopeInteractiveCSS(s.css);
  const payload = JSON.stringify({
    id,
    code: s.javascript,
    state: personal?.state ?? JSON.parse(s.initialState),
    token: personal?.token || "",
    personal: !!personal,
    tickMs: personal?.tickMs || 0,
  }).replace(/</g, "\\u003c");
  const runtime = `const cfg=${payload};const initial=cfg.state;let state=initial,worker=null,timeout=null,ready=false,queued=null;const status=document.getElementById('host-status');const root=document.getElementById('game-root');const ids=new Map(Array.from(root.querySelectorAll('[id]')).map(el=>[el.id,el]));const attr=new Set('x y x1 y1 x2 y2 cx cy r width height fill stroke d points aria-label'.split(' '));
 const workerSource="'use strict';const send=postMessage.bind(globalThis);const safeJSON=JSON;for(const k of ['fetch','XMLHttpRequest','WebSocket','EventSource','Worker','SharedWorker','importScripts','indexedDB','caches','postMessage','close']){try{Object.defineProperty(globalThis,k,{value:undefined,writable:false,configurable:false});}catch{}}const update=("+cfg.code+");onmessage=e=>{try{const result=update(e.data.event,e.data.state);const text=safeJSON.stringify(result);if(text.length>32000)throw Error('state');send({result:safeJSON.parse(text)});}catch{send({error:true});}};";
 function stop(message){if(worker)worker.terminate();worker=null;ready=false;clearTimeout(timeout);status.textContent=message;}
 function run(event){if(!worker)return;if(!ready){queued=event;return;}ready=false;timeout=setTimeout(()=>stop('Компонент превысил время выполнения. Нажмите «Начать заново».'),700);worker.postMessage({event,state});}
 function start(){stop('Запускаем…');state=JSON.parse(JSON.stringify(initial));root.querySelectorAll('[hidden]').forEach(el=>el.hidden=false);const url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));worker=new Worker(url);URL.revokeObjectURL(url);worker.onerror=()=>stop(cfg.personal?'Инструмент остановлен из-за ошибки. Нажмите «Перезапустить».':'В логике компонента обнаружена ошибка. Обычная практика доступна.');worker.onmessage=e=>{clearTimeout(timeout);const r=e.data.result;if(e.data.error||!r||!r.state||typeof r.state!=='object'||!Array.isArray(r.patches)||r.patches.length>100){stop('Компонент вернул некорректный результат.');return;}state=r.state;for(const p of r.patches){const el=ids.get(p.id);if(!el)continue;if(typeof p.text==='string')el.textContent=p.text.slice(0,2000);if(typeof p.value==='string'||typeof p.value==='number')el.value=String(p.value).slice(0,2000);if(typeof p.className==='string'&&/^[a-z0-9_ -]{0,200}$/i.test(p.className))el.setAttribute('class',p.className);if(typeof p.disabled==='boolean')el.disabled=p.disabled;if(typeof p.hidden==='boolean')el.hidden=p.hidden;if(typeof p.checked==='boolean')el.checked=p.checked;for(const[k,v]of Object.entries(p.attributes||{})){const t=String(v);if(attr.has(k)&&t.length<=1500&&!/[<>\\\\]/.test(t)&&!/(?:url|javascript|https?):/i.test(t))el.setAttribute(k,t);}}status.textContent=cfg.personal?'Личный инструмент':'Исследуйте модель, затем проверьте понимание отдельно.';if(cfg.personal)parent.postMessage({type:'didapt-component-state',id:cfg.id,token:cfg.token,state,height:Math.min(900,document.body.scrollHeight)},'*');ready=true;if(queued){const next=queued;queued=null;run(next);}};ready=true;run({action:'init',value:'',id:''});}
 function emit(el){if(!el||!el.dataset.action)return;if(el.dataset.action==='reset'||el.dataset.action==='restart'){location.reload();return;}run({action:el.dataset.action,value:el.dataset.value??el.value??'',id:el.id||'',checked:!!el.checked});}root.addEventListener('click',e=>{const el=e.target.closest('button[data-action],[data-action][role="button"]');if(el)emit(el);});root.addEventListener('input',e=>{if(e.target.matches('input[data-action]:not([type=checkbox]):not([type=radio]),textarea[data-action]'))emit(e.target);});root.addEventListener('change',e=>{if(e.target.matches('select[data-action],input[type="checkbox"][data-action],input[type="radio"][data-action]'))emit(e.target);});let dragged='';root.addEventListener('dragstart',e=>{const el=e.target.closest('[draggable="true"]');dragged=el?.dataset.value||'';});root.addEventListener('dragover',e=>{if(e.target.closest('[data-action]'))e.preventDefault();});root.addEventListener('drop',e=>{const el=e.target.closest('[data-action]');if(el){e.preventDefault();run({action:el.dataset.action,value:dragged,id:el.id||''});}});document.getElementById('host-reset').onclick=()=>location.reload();let ticker=cfg.tickMs>=1000?setInterval(()=>run({action:'tick',value:String(Date.now()),id:''}),cfg.tickMs):null;window.addEventListener('pagehide',()=>{clearInterval(ticker);stop('')});start();`;
  // The assessment key and source material are deliberately absent from the document and Worker payload.
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"><style>body{margin:0;padding:16px;font:15px/1.5 system-ui;color:#193e31;background:#f6faf7}*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}svg{max-width:100%}.host-footer{margin-top:20px;padding-top:12px;border-top:1px solid #d5e4dc;font-size:12px}.host-footer button{padding:7px 12px;border:1px solid #bbcec1;border-radius:8px;background:white}#host-status{display:block;margin:8px 0}${s.css}</style></head><body><main id="game-root">${s.html}</main><footer class="host-footer"><button id="host-reset">${personal?"Перезапустить":"Начать заново"}</button><span id="host-status" role="status">Запускаем…</span></footer><script nonce="${nonce}">${runtime}</script></body></html>`;
}
