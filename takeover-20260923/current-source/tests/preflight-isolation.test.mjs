import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const source=readFileSync(new URL('../app/api/listing/preflight/route.ts',import.meta.url),'utf8');
function route(invalidProduct=false){
 const calls=[]; const module={exports:{}};
 const configs={tiktok:{selected:true,storeId:'unsupported'},shein:{selected:true,storeId:'4640053'}};
 const payload={product:{},assets:[],configs};
 const mocks={
  '@/lib/listing/listing-request':{parseListingRequest:async()=>({payload,assetHashes:[]})},
  '@/lib/listing/registry':{getConnections:()=>[]},
  '@/lib/listing/validation':{validateListing:p=>invalidProduct || p.configs.tiktok ? [{severity:'BLOCKING',message:'blocked'}]:[]},
  '@/lib/listing/platform-preflight':{runChannelPreflights:async p=>{calls.push(Object.keys(p.configs));return {results:[{action:'create_candidate'}],issues:[]}}},
  '@/lib/listing/publication-readiness':{publicationReadiness:async()=>({ready:false,targets:[]})}
 };
 runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:id=>{assert.ok(mocks[id]);return mocks[id]},Response,Date});
 return {post:module.exports.POST,calls};
}
test('unsupported TikTok does not suppress SHEIN live checks; combined publication stays blocked',async()=>{
 const r=route();const result=await (await r.post(new Request('http://localhost'))).json();
 assert.equal(JSON.stringify(r.calls),JSON.stringify([['shein']]));assert.equal(result.channelChecks.length,1);assert.equal(result.publishEnabled,false);assert.equal(result.ok,false);
});
test('invalid shared product prevents every remote check',async()=>{
 const r=route(true);const result=await(await r.post(new Request('http://localhost'))).json();assert.equal(r.calls.length,0);assert.equal(result.publishEnabled,false);
});
