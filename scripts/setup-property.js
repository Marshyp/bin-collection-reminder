'use strict';
const {createInterface}=require('node:readline/promises');
const {stdin,stdout}=require('node:process');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {API,apiHeaders,propertyToken}=require('../lambda/provider');
const stateFile=path.join(__dirname,'..','.property-lookup.json');
const outputFile=path.join(__dirname,'..','lambda','config.local.json');
const sleep=ms=>new Promise(res=>setTimeout(res,ms));
const token=process.env.WHENISBINS_API_TOKEN||'';
const rl=createInterface({input:stdin,output:stdout});
async function call(route,{method='GET',body,key}={}){
  const response=await fetch(API+route,{method,headers:{...apiHeaders(token),...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok){
    const retry=response.headers.get('retry-after');
    throw Error('Provider HTTP '+response.status+(retry?'; Retry-After: '+retry:'')+'. If a lookup is pending, resume it later; do not start a duplicate.');
  }
  return {data:await response.json(),retryAfter:response.headers.get('retry-after')};
}
function saveState(state) {fs.writeFileSync(stateFile,JSON.stringify(state,null,2),{mode:0o600});}
async function main(){
  if(!stdin.isTTY) throw Error('Run this setup interactively in a private terminal.');
  console.log('Bin Buddy property setup uses the independent WhenIsBins service, which receives your postcode and selected property. Collection data is sourced from councils. Read https://whenisbins.com/v1/guide and the linked terms and privacy policy. For regular use request a free API token.');
  if((await rl.question('Proceed with the third-party service? [yes/no] ')).trim().toLowerCase()!=='yes') return;
  let state;
  if(fs.existsSync(stateFile)){
    console.log('A previous private lookup is pending.');
    if((await rl.question('Resume the existing lookup? [yes/no] ')).trim().toLowerCase()!=='yes') return;
    state=JSON.parse(fs.readFileSync(stateFile,'utf8'));
  } else {
    const postcode=(await rl.question('UK postcode: ')).trim().toUpperCase();
    if(!/^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(postcode)) throw Error('Enter a valid full UK postcode.');
    const {data}=await call('/addresses?postcode='+encodeURIComponent(postcode));
    const body={postcode};
    if(data.required_input==='property_id'&&Array.isArray(data.candidates)&&data.candidates.length){
      data.candidates.forEach((c,i)=>console.log((i+1)+'. '+String(c.label)));
      const index=Number(await rl.question('Select the exact property number from the list: '))-1;
      if(!Number.isInteger(index)||!data.candidates[index]) throw Error('No valid selection.');
      const selected=data.candidates[index];
      if((await rl.question('Confirm '+selected.label+'? [yes/no] ')).trim().toLowerCase()!=='yes') return;
      body.property_id=selected.id;
    }else if(data.required_input==='property'){
      body.property=(await rl.question('First line of your property address: ')).trim();
      if(!body.property) throw Error('No property supplied.');
      if((await rl.question('Confirm this is your exact property? [yes/no] ')).trim().toLowerCase()!=='yes') return;
    } else throw Error('This setup supports exact property lookups only. Use the provider website for other address journeys.');
    state={body,key:randomUUID(),id:null};
    saveState(state);
  }
  let result;
  if(state.id) result=await call('/lookups/'+encodeURIComponent(state.id));
  else {
    result=await call('/lookups',{method:'POST',body:state.body,key:state.key});
    state.id=result.data.id;
    if(typeof state.id!=='string'||!state.id) throw Error('Missing lookup ID.');
    saveState(state);
  }
  const deadline=Date.now()+120000;
  while(['queued','running','partial'].includes(result.data.status)){
    const retry=result.retryAfter;
    const seconds=Number(retry);
    const delay=Math.max(5000,retry!=null&&Number.isFinite(seconds)?seconds*1000:0,Number.isFinite(Date.parse(retry))?Date.parse(retry)-Date.now():0);
    if(Date.now()+delay>deadline){console.log('Lookup still running. Run setup again to resume the same lookup.');return;}
    await sleep(delay);
    result=await call('/lookups/'+encodeURIComponent(state.id));
  }
  if(result.data.status!=='done'||result.data.result?.address_match!=='exact'){
    console.log('The provider did not return a confirmed exact property. No live configuration was written. Inspect the council checker or provider guide. To start over, remove the private .property-lookup.json file.');
    return;
  }
  const schedule=result.data.result;
  propertyToken(schedule.property_id);
  console.log('Council: '+String(schedule.council?.name||'unknown'));
  console.log('Matched property: '+String(schedule.matched_address||'not supplied'));
  if((await rl.question('Use this exact match for Bin Buddy? [yes/no] ')).trim().toLowerCase()!=='yes') return;
  if(fs.existsSync(outputFile)&& (await rl.question('Replace the existing private config file? [yes/no] ')).trim().toLowerCase()!=='yes') return;
  const skillId=(await rl.question('Alexa skill ID (from the developer console, amzn1.ask.skill.…): ')).trim();
  if(!/^amzn1\.ask\.skill\.[a-fA-F0-9-]{36}$/.test(skillId)) throw Error('A valid skill ID is required.');
  const gardenWasteSubscribed=(await rl.question('Do you subscribe to garden waste collections? [yes/no] ')).trim().toLowerCase()==='yes';
  fs.writeFileSync(outputFile,JSON.stringify({provider:'whenisbins',propertyId:schedule.property_id,apiToken:token,skillId,reminderTime:'19:00',gardenWasteSubscribed,enableTestReminder:true},null,2),{mode:0o600});
  fs.unlinkSync(stateFile);
  console.log('Saved private lambda/config.local.json. Never commit it or share it. See README for hosting and deployment.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>rl.close());
