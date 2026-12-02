import{test}from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
const base=process.env.TEST_URL||'http://127.0.0.1:3002';
test('HTTP: an unexplained prerequisite blocks grading, the owned bridge restores practice, and opening never claims mastery',async()=>{
 async function request(path:string,body?:unknown,cookie=''){const r=await fetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {r,data:await r.json()};}
 const auth=await request('workspace',{}),other=await request('workspace',{}),cookie=auth.r.headers.get('set-cookie')!.split(';')[0],foreign=other.r.headers.get('set-cookie')!.split(';')[0];
 await request('courses/python/enroll',{},cookie);const lesson=await request('lessons/python-l0',undefined,cookie);assert.equal(lesson.r.status,200);const ex=lesson.data.lesson.exercises[0];
 const answer={exerciseId:ex.id,requestId:randomUUID(),answer:'5',hints:0,latency:5,readTime:20,confidence:0.6};
 assert.equal((await request('attempts',answer,cookie)).r.status,409);
 const gate=await request('learning-consistency?exercise='+encodeURIComponent(ex.id),undefined,cookie);assert.equal(gate.data.ready,false);assert.ok(gate.data.bridges.length);
 assert.equal((await request('learning-consistency',{action:'ack',bridgeId:gate.data.bridges[0].id},foreign)).r.status,404);
 for(const b of gate.data.bridges){assert.ok(b.body.example);assert.equal((await request('learning-consistency',{action:'ack',bridgeId:b.id},cookie)).r.status,200);}
 assert.equal((await request('learning-consistency?exercise='+encodeURIComponent(ex.id),undefined,cookie)).data.ready,true);
 const glossary=await request('learning-consistency?course=python',undefined,cookie);assert.ok(glossary.data.concepts.every((c:any)=>c.state!=='MASTERED'));
 const checked=await request('attempts',answer,cookie);assert.equal(checked.r.status,200);assert.equal(checked.data.score,1);
 assert.equal((await request('attempts',answer,cookie)).data.xp,checked.data.xp);
});
