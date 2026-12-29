import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sign,X509Certificate} from 'node:crypto';
import {certificateUrl,createVerifier,validateChain,validateEnvelope} from '../worker/auth.mjs';
import {createWorker} from '../worker/index.mjs';

const skillId='amzn1.ask.skill.01234567-1234-1234-1234-0123456789ab';
const env={ALEXA_SKILL_ID:skillId};
const certUrl='https://s3.amazonaws.com/echo.api/fixture.pem';
let dir,fixture;
const read=name=>fs.readFileSync(path.join(dir,name),'utf8');
function openssl(...args){execFileSync('openssl',args,{cwd:dir,stdio:'ignore'});}
function cert(name,issuer,san,ca){
  openssl('req','-new','-newkey','rsa:2048','-nodes','-keyout',name+'.key','-out',name+'.csr','-subj','/CN='+name);
  fs.writeFileSync(path.join(dir,name+'.ext'),ca?'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\n':'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nsubjectAltName=DNS:'+san+'\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid,issuer\n');
  openssl('x509','-req','-in',name+'.csr','-CA',issuer+'.pem','-CAkey',issuer+'.key','-CAcreateserial','-out',name+'.pem','-days','3','-sha256','-extfile',name+'.ext');
}
before(()=>{
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'bin-buddy-certs-'));
  openssl('req','-x509','-newkey','rsa:2048','-nodes','-keyout','root.key','-out','root.pem','-days','3','-sha256','-subj','/CN=Bin Buddy Test Root','-addext','basicConstraints=critical,CA:TRUE,pathlen:1','-addext','keyUsage=critical,keyCertSign,cRLSign','-addext','subjectKeyIdentifier=hash');
  cert('intermediate','root',null,true);
  cert('leaf','intermediate','echo-api.amazon.com',false);
  cert('wrong','intermediate','wrong.example',false);
  const root=read('root.pem');
  fixture={root,leaf:read('leaf.pem'),intermediate:read('intermediate.pem'),wrong:read('wrong.pem'),key:read('leaf.key'),trust:{[new X509Certificate(root).subject]:[root]}};
});
after(()=>{if(dir)fs.rmSync(dir,{recursive:true,force:true});});

function event(now=new Date(),overrides={}){
  return {version:'1.0',context:{System:{application:{applicationId:skillId}}},session:{application:{applicationId:skillId}},request:{type:'LaunchRequest',requestId:'test-request',timestamp:now.toISOString()},...overrides};
}
function signed(body=JSON.stringify(event()),headers={}){
  return new Request('https://bin-buddy.example/alexa',{method:'POST',body,headers:{'content-type':'application/json','signaturecertchainurl':certUrl,'signature-256':sign('RSA-SHA256',Buffer.from(body),fixture.key).toString('base64'),...headers}});
}
function verifier(overrides={}){
  let calls=0;
  const verify=createVerifier({trustStore:fixture.trust,fetchImpl:async(url,options)=>{
    calls++;
    assert.equal(url,certUrl);assert.equal(options.redirect,'error');
    return new Response(fixture.leaf+'\n'+fixture.intermediate);
  },...overrides});
  return {verify,calls:()=>calls};
}
test('certificate URL is normalized, constrained to Amazon and rejects SSRF variants',()=>{
  assert.equal(certificateUrl('https://S3.amazonaws.com:443/echo.api/../echo.api//fixture.pem#abc'),certUrl);
  for(const url of [
    'http://s3.amazonaws.com/echo.api/fixture.pem','https://evil.test/echo.api/fixture.pem',
    'https://s3.amazonaws.com.evil.test/echo.api/fixture.pem','https://s3.amazonaws.com@evil.test/echo.api/fixture.pem',
    'https://user@s3.amazonaws.com/echo.api/fixture.pem','https://s3.amazonaws.com:444/echo.api/fixture.pem',
    'https://s3.amazonaws.com/echo.api/../private.pem','https://s3.amazonaws.com/ECHO.API/fixture.pem',
    'https://s3.amazonaws.com/echo.api/%2f..%2fprivate.pem','https://s3.amazonaws.com/echo.api/fixture.pem?x=1'
  ])assert.throws(()=>certificateUrl(url));
});
test('requires exact skill ID, valid UTC timestamp within 150s in either direction',()=>{
  const now=new Date();
  assert.doesNotThrow(()=>validateEnvelope(event(now),skillId,now));
  assert.throws(()=>validateEnvelope(event(new Date(+now-151000)),skillId,now));
  assert.throws(()=>validateEnvelope(event(new Date(+now+151000)),skillId,now));
  const e=event(now);e.request.timestamp='not-a-date';assert.throws(()=>validateEnvelope(e,skillId,now));
  assert.throws(()=>validateEnvelope(event(now),'different',now));
  const m=event(now);m.session.application.applicationId='different';assert.throws(()=>validateEnvelope(m,skillId,now));
});
test('PKIX verifies a trusted chain, not untrusted roots, wrong SAN or expired certs',async()=>{
  const now=new Date();
  const data=fixture.leaf+'\n'+fixture.intermediate;
  const validated=await validateChain(data,now,fixture.trust);
  assert.ok(validated.key);
  await assert.rejects(validateChain(data,now,{}));
  await assert.rejects(validateChain(data+'\n'+fixture.root,now,{}));
  await assert.rejects(validateChain(fixture.wrong+'\n'+fixture.intermediate,now,fixture.trust));
  await assert.rejects(validateChain(data,new Date(+now+4*86400000),fixture.trust));
  await assert.rejects(validateChain(fixture.leaf+'\n'+fixture.root,now,fixture.trust));
});
test('verifies signed raw body, caches valid certificate, rejects altered body',async()=>{
  const {verify,calls}=verifier();
  const original=JSON.stringify(event());
  assert.equal((await verify(signed(original),skillId)).request.type,'LaunchRequest');
  assert.equal((await verify(signed(original),skillId)).request.type,'LaunchRequest');
  assert.equal(calls(),1);
  const bad=signed(original+' ',{'signature-256':sign('RSA-SHA256',Buffer.from(original),fixture.key).toString('base64')});
  await assert.rejects(verify(bad,skillId));
});
test('rejects unsigned, stale or oversized input prior to certificate fetch',async()=>{
  const {verify,calls}=verifier();
  await assert.rejects(verify(signed(undefined,{'signature-256':''}),skillId));
  await assert.rejects(verify(signed(JSON.stringify(event(new Date(Date.now()-180000)))),skillId));
  await assert.rejects(verify(signed(' '.repeat(70000)),skillId));
  await assert.rejects(verify(signed(undefined,{'signaturecertchainurl':'https://evil.test/cert.pem'}),skillId));
  assert.equal(calls(),0);
});
test('Worker endpoints gate dispatch and reject unsigned/incorrect skill requests',async()=>{
  const {verify,calls}=verifier();let dispatches=0;
  const worker=createWorker({verify,makeHandler:()=>async()=>{dispatches++;return {version:'1.0',response:{shouldEndSession:true}};}});
  assert.equal((await worker.fetch(new Request('https://x/health'),env)).status,200);
  assert.equal((await worker.fetch(new Request('https://x/alexa'),env)).status,405);
  assert.equal((await worker.fetch(new Request('https://x/anything'),env)).status,404);
  assert.equal((await worker.fetch(signed(),{})).status,503);
  assert.equal((await worker.fetch(signed(undefined,{'signature-256':''}),env)).status,400);
  assert.equal((await worker.fetch(signed(),{ALEXA_SKILL_ID:'amzn1.ask.skill.aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'})).status,400);
  assert.equal(dispatches,0);assert.equal(calls(),0);
  assert.equal((await worker.fetch(signed(),env)).status,200);
  assert.equal(dispatches,1);assert.equal(calls(),1);
});
test('verified signed request invokes actual demo handler',async()=>{
  const {verify}=verifier();
  const worker=createWorker({verify});
  const response=await worker.fetch(signed(),env);
  assert.equal(response.status,200);
  assert.match((await response.json()).response.outputSpeech.text,/^Demo data/);
});
test('Cloudflare local workerd runtime verifies a real signed request end to end',async()=>{
  // The test-only bundle substitutes an isolated CA and certificate fetch.
  // Production worker/index.mjs never accepts a trust override from env or HTTP.
  const [{build},{Miniflare}]=await Promise.all([import('esbuild'),import('miniflare')]);
  const script=`
    import {createWorker} from './worker/index.mjs';
    import {createVerifier} from './worker/auth.mjs';
    const verify=createVerifier({trustStore:${JSON.stringify(fixture.trust)},fetchImpl:async()=>new Response(${JSON.stringify(fixture.leaf+'\n'+fixture.intermediate)})});
    export default createWorker({verify});
  `;
  const bundle=await build({stdin:{contents:script,resolveDir:process.cwd(),sourcefile:'runtime-test.mjs'},bundle:true,format:'esm',platform:'neutral',target:'es2022',external:['node:*'],write:false});
  const mf=new Miniflare({workers:[{config:{name:'bin-buddy-test',compatibilityDate:'2026-12-28',manifest:{mainModule:'index.mjs',modulesRoot:process.cwd(),modules:{'index.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},env:{ALEXA_SKILL_ID:{type:'text',value:skillId}}}}],telemetry:{enabled:false}});
  try{
    const health=await mf.dispatchFetch('https://unit.test/health');
    assert.equal(health.status,200);
    const original=JSON.stringify(event());
    const request=signed(original);
    const valid=await mf.dispatchFetch('https://unit.test/alexa',{method:'POST',headers:request.headers,body:original});
    assert.equal(valid.status,200,await valid.clone().text());
    assert.match((await valid.json()).response.outputSpeech.text,/^Demo data/);
    const altered=await mf.dispatchFetch('https://unit.test/alexa',{method:'POST',headers:request.headers,body:original+' '});
    assert.equal(altered.status,400);
  }finally{await mf.dispose();}
});
