import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
const entry=resolve(process.argv[2]??'node_modules/dsh-metaontic-connector/dist/mcp.js'),child=spawn(process.execPath,[entry],{stdio:['pipe','pipe','pipe'],env:{...process.env,METAONTIC_CONNECTOR_API_KEY:''}});
let i=0;const pending=new Map();const rl=createInterface({input:child.stdout});
rl.on('line',line=>{const m=JSON.parse(line);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error('MCP request failed')):p.resolve(m.result)}});
child.on('error',error=>{for(const p of pending.values())p.reject(error)});
const rpc=(method,params={})=>new Promise((resolve,reject)=>{const id=++i;pending.set(id,{resolve,reject});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')});
const timer=setTimeout(()=>{child.kill();process.exitCode=1;for(const p of pending.values())p.reject(Error('MCP smoke timed out'))},15000);
try{await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'packed-smoke',version:'1.0.0'}});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');const {tools}=await rpc('tools/list');assert.ok(tools.some(t=>t.name==='media_health_check'));assert.ok(!tools.some(t=>t.name.includes('submit')));const h=await rpc('tools/call',{name:'media_health_check',arguments:{}});assert.equal(JSON.parse(h.content[0].text).configured,false);console.log('Packed stdio handshake/list/health verified without API calls.')}finally{clearTimeout(timer);child.kill();rl.close()}
