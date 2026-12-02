import assert from "node:assert/strict";
// Models the learner reading the prerequisite cards shown by the actual UI.
export async function readPrerequisites(base:string,cookie:string,params:Record<string,string>) {
  if(!cookie)return;
  const headers={Cookie:cookie,Origin:base,"Content-Type":"application/json"};
  const r=await fetch(base+"/api/learning-consistency?"+new URLSearchParams(params),{headers});
  if([404,409].includes(r.status))return; // Preserve ownership and locked-lesson negative tests.
  const gate=await r.json();assert.ok(r.ok,JSON.stringify(gate));
  for(const bridge of gate.bridges){assert.ok(bridge.body.explanation.length>2);assert.ok(bridge.body.example.length>2);const ack=await fetch(base+"/api/learning-consistency",{method:"POST",headers,body:JSON.stringify({action:"ack",bridgeId:bridge.id})});assert.equal(ack.status,200);}
}
export async function prepareTestAnswer(base:string,path:string,body:any,cookie:string,origin=base) {
  if(origin!==base)return;
  if(path==="attempts"&&body?.exerciseId)await readPrerequisites(base,cookie,{exercise:body.exerciseId});
  if(path.startsWith("lessons/")&&path.endsWith("/study")&&body?.action==="check")await readPrerequisites(base,cookie,{lesson:path.split("/")[1],micro:body.kind});
}
