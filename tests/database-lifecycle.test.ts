import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeDatabase,disposeDatabase,type DatabaseLifecycle} from '../lib/database-lifecycle';
import type{DB}from'../lib/db';
const fake:DB={async all(){return[];},async get(){return undefined;},async run(){},async tx(fn){return fn(fake);}};
test('A failed cold connection can be established on the next request',async()=>{
 const state:DatabaseLifecycle={};let connections=0;
 const connect=async()=>{if(++connections===1)throw Error('Connection terminated unexpectedly');return fake;};
 await assert.rejects(initializeDatabase(state,connect,async()=>{}));
 assert.equal(await initializeDatabase(state,connect,async()=>{}),fake);assert.equal(connections,2);
});
test('A failed schema readiness check is retried rather than poisoning the worker',async()=>{
 const state:DatabaseLifecycle={};let connections=0,checks=0;
 const connect=async()=>{connections++;return fake;},verify=async()=>{if(++checks===1)throw Error('Query read timeout');};
 await assert.rejects(initializeDatabase(state,connect,verify));
 const db=await initializeDatabase(state,connect,verify);await db.run('SELECT 1');
 assert.equal(connections,1);assert.equal(checks,2);
});
test('Concurrent work shares initialization inside a request and disposal prevents cross-request reuse',async()=>{
 const state:DatabaseLifecycle={};let connections=0,checks=0,closed=0;
 const connect=async()=>{connections++;state.dispose=async()=>{closed++;};return fake;},verify=async()=>{checks++;};
 await Promise.all([initializeDatabase(state,connect,verify),initializeDatabase(state,connect,verify)]);
 assert.equal(connections,1);assert.equal(checks,1);await disposeDatabase(state);await disposeDatabase(state);assert.equal(closed,1);
 await initializeDatabase(state,connect,verify);assert.equal(connections,2);assert.equal(checks,2);await disposeDatabase(state);assert.equal(closed,2);
});
