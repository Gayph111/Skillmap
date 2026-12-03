import ts from "typescript";
import path from "node:path";
import { z } from "zod";
import { randomBytes } from "node:crypto";
export function compilePlayground(input: unknown) {
  const { code } = z
    .object({ code: z.string().max(20000) })
    .strict()
    .parse(input);
  const filename = "/skillmap-playground/input.ts",
    options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      strict: true,
      skipLibCheck: true,
      noEmitOnError: false,
      types: [],
      lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
    };
  const library = path.dirname(ts.getDefaultLibFilePath(options));
  const host = ts.createCompilerHost(options);
  const allowed = (name: string) => {
    const resolved = path.resolve(name);
    return (
      path.dirname(resolved) === path.resolve(library) &&
      /^lib(?:\.[a-z0-9.-]+)?\.d\.ts$/i.test(path.basename(resolved))
    );
  };
  const read = (name: string) =>
    name === filename
      ? code
      : allowed(name)
        ? ts.sys.readFile(name)
        : undefined;
  host.readFile = read;
  host.fileExists = (name) =>
    name === filename || (allowed(name) && ts.sys.fileExists(name));
  host.getSourceFile = (name, language) => {
    const text = read(name);
    return text === undefined
      ? undefined
      : ts.createSourceFile(name, text, language, true);
  };
  host.resolveModuleNames = (names) => names.map(() => undefined);
  let javascript = "";
  host.writeFile = (name, text) => {
    if (name.endsWith(".js")) javascript = text;
  };
  const program = ts.createProgram([filename], options, host);
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => !d.file || d.file.fileName === filename)
    .slice(0, 30)
    .map((d) => {
      const point =
        d.file && d.start !== undefined
          ? d.file.getLineAndCharacterOfPosition(d.start)
          : null;
      return {
        code: d.code,
        line: point ? point.line + 1 : null,
        column: point ? point.character + 1 : null,
        message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
      };
    });
  program.emit();
  return { javascript, diagnostics };
}
// The parent only sends compiled code. Execution has no access to the site, cookies or network.
export function playgroundDocument(token: string) {
  const nonce = randomBytes(18).toString("base64");
  const prelude=String.raw`const out=postMessage.bind(globalThis);const safeString=String;let lines=0,syncDone=false;const pending=new Set();const nativeTimeout=setTimeout.bind(globalThis),nativeClear=clearTimeout.bind(globalThis),nativeInterval=setInterval.bind(globalThis),nativeClearInterval=clearInterval.bind(globalThis);const display=v=>{try{return typeof v==='string'?v:JSON.stringify(v)}catch{return safeString(v)}};const write=(level,args)=>{if(++lines<=150)out({kind:'output',level,text:args.map(display).join(' ').slice(0,4000)})};console={log:(...v)=>write('log',v),info:(...v)=>write('log',v),warn:(...v)=>write('warn',v),error:(...v)=>write('error',v)};const complete=()=>nativeTimeout(()=>{if(syncDone&&pending.size===0)out({kind:'done'})},0);setTimeout=(fn,ms,...args)=>{if(typeof fn!=='function')throw Error('Use a callback function');const id=nativeTimeout(()=>{try{fn(...args)}catch(e){write('error',[e.name+': '+e.message])}finally{pending.delete(id);complete()}},ms);pending.add(id);return id};clearTimeout=id=>{nativeClear(id);pending.delete(id);complete()};setInterval=(fn,ms,...args)=>{if(typeof fn!=='function')throw Error('Use a callback function');const id=nativeInterval(()=>{try{fn(...args)}catch(e){write('error',[e.name+': '+e.message])}},ms);pending.add(id);return id};clearInterval=id=>{nativeClearInterval(id);pending.delete(id);complete()};for(const k of ['fetch','XMLHttpRequest','WebSocket','EventSource','Worker','SharedWorker','importScripts','indexedDB','caches'])try{Object.defineProperty(globalThis,k,{value:undefined,writable:false,configurable:false})}catch{};onunhandledrejection=e=>write('error',[e.reason]);try{
`;
  const postlude=String.raw`
}catch(e){write('error',[e.name+': '+e.message])}syncDone=true;complete();`;
  const runtime = `const token=${JSON.stringify(token)};let worker=null,timer=null;const send=(kind,data)=>parent.postMessage({type:'didapt-playground',token,kind,...data},'*');const stop=()=>{clearTimeout(timer);if(worker)worker.terminate();worker=null;};window.onmessage=e=>{if(e.source!==parent||e.data?.token!==token)return;if(e.data.action==='stop'){stop();send('done',{});return;}if(e.data.action!=='run'||typeof e.data.code!=='string'||e.data.code.length>60000)return;stop();const code=e.data.code;const pre=${JSON.stringify(prelude)};const post=${JSON.stringify(postlude)};const url=URL.createObjectURL(new Blob([pre+code+post],{type:'text/javascript'}));worker=new Worker(url);URL.revokeObjectURL(url);let total=0;worker.onmessage=e=>{const d=e.data;if(d?.kind==='output'&&typeof d.text==='string'&&++total<=150)send('output',{level:d.level==='error'?'error':d.level==='warn'?'warn':'log',text:d.text.slice(0,4000)});if(d?.kind==='done'){clearTimeout(timer);timer=setTimeout(()=>{stop();send('done',{})},50)}};worker.onerror=e=>{send('output',{level:'error',text:String(e.message).slice(0,1000)});stop();send('done',{})};timer=setTimeout(()=>{stop();send('output',{level:'error',text:'Выполнение остановлено: превышено 3 секунды.'});send('done',{})},3000);};send('ready',{});window.onpagehide=stop;`;
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"><script nonce="${nonce}">${runtime}</script>`;
}
