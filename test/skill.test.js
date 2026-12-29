'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {londonDay,addDays,isoAtLondon,validDate}=require('../lambda/dates');
const {normalize,createProvider}=require('../lambda/provider');
const {plans,payload,sameReminder,reminderClient}=require('../lambda/reminders');
const {createHandler}=require('../lambda');
const now=new Date('2026-12-29T12:00:00Z');
const config={provider:'whenisbins',propertyId:'p:example123456789',skillId:'amzn1.ask.skill.test',reminderTime:'19:00',gardenWasteSubscribed:false,enableTestReminder:true};
const clock=()=>now;
const sample=()=>({
  address_match:'exact',date_confidence:'published_calendar',date_completeness:'full_horizon',
  retrieved_at:'2026-12-28T12:00:00Z',refresh_due_at:'2027-01-04T12:00:00Z',
  collections:[
    {name:'Blue bin',waste_type:'recycling',dates:['2026-12-30','2027-01-13'],dates_complete:true},
    {name:'Grey bin',waste_type:'refuse',dates:['2027-01-06'],dates_complete:true},
    {name:'Green bin',waste_type:'garden',subscription_required:true,dates:['2026-12-30'],dates_complete:true}
  ],
  by_date:[
    {date:'2026-12-30',collections:[{name:'Blue bin',waste_type:'recycling'},{name:'Green bin',waste_type:'garden',subscription_required:true}]},
    {date:'2027-01-06',collections:[{name:'Grey bin',waste_type:'refuse'}]},
    {date:'2027-01-13',collections:[{name:'Blue bin',waste_type:'recycling'}]}
  ]
});
const envelope=(name,attrs={},slots={})=>({request:{type:'IntentRequest',intent:{name,slots}},context:{System:{application:{applicationId:config.skillId}}},session:{attributes:attrs,application:{applicationId:config.skillId}}});
const speech=r=>r.response.outputSpeech.text;
function mockHandler({schedule=normalize(sample(),now),alerts=[],...opts}={}){
  const calls=[];
  const client={list:async()=>alerts,create:async(p)=>{calls.push(p);return 'alert-token';}};
  const handler=createHandler(config,{clock,provider:async()=>schedule,makeReminderClient:()=>client,...opts});
  return {handler,calls};
}
test('UK dates cross BST midnight and year boundary',()=>{
  assert.equal(londonDay(new Date('2027-06-01T23:30:00Z')),'2027-06-02');
  assert.equal(addDays('2026-12-31',1),'2027-01-01');
  assert.equal(isoAtLondon('2027-06-01','19:00').toISOString(),'2027-06-01T18:00:00.000Z');
  assert.equal(isoAtLondon('2026-12-31','19:00').toISOString(),'2026-12-31T19:00:00.000Z');
  assert.throws(()=>isoAtLondon('2027-03-28','01:30'));
  assert.equal(validDate('2026-02-29'),false);
});
test('normalizes published dates and refuses representative properties',()=>{
  const schedule=normalize(sample(),now);
  assert.equal(schedule.days.length,3); assert.equal(schedule.stale,false);
  assert.equal(schedule.days[0].services[1].subscription,true);
  assert.throws(()=>normalize({...sample(),address_match:'postcode_representative'},now));
  const bad=sample();bad.by_date[0].date='2027-01-01';assert.throws(()=>normalize(bad,now));
});
test('queries tomorrow, specific date, bin and upcoming dates',async()=>{
  const {handler}=mockHandler();
  assert.match(speech(await handler(envelope('TomorrowIntent'))),/Blue bin.*Green bin if subscribed/);
  assert.match(speech(await handler(envelope('DateIntent',{}, {Date:{value:'2027-01-06'}}))),/Grey bin/);
  assert.match(speech(await handler(envelope('BinIntent',{}, {Bin:{value:'gray',resolutions:{resolutionsPerAuthority:[{status:{code:'ER_SUCCESS_MATCH'},values:[{value:{name:'grey'}}]}]}}}))),/Grey bin/);
  assert.match(speech(await handler(envelope('UpcomingIntent'))),/13 January/);
  assert.match(speech(await handler(envelope('TodayIntent'))),/no matching collection listed/i);
});
test('does not fabricate dates and preserves stale status',()=>{
  const s=normalize({...sample(),refresh_due_at:'2026-12-29T00:00:00Z'},now);
  assert.equal(s.stale,true);assert.equal(plans(s,config,now).length,0);
  assert.equal(plans({...s,stale:false,confidence:'council_projection'},config,now).length,0);
});
test('evening-before plans respect optional subscriptions and local time',()=>{
  const s=normalize(sample(),now);
  assert.equal(plans(s,config,now)[0].label,'Blue bin');
  const p=plans(s,{...config,gardenWasteSubscribed:true},now)[0];
  assert.equal(p.label,'Blue + green bins');
  assert.equal(p.reminderDay,'2026-12-29');
  const body=payload(p,now);assert.equal(body.trigger.timeZoneId,'Europe/London');
  assert.equal(body.trigger.scheduledTime,'2026-12-29T19:00:00.000');
  assert.match(body.alertInfo.spokenInfo.content[0].ssml,/collection tomorrow/);
  assert.equal(plans(s,config,new Date('2026-12-29T20:00:00Z'))[0].collectionDate,'2027-01-06');
});
test('permission consent, no action until explicit yes and correct plan',async()=>{
  const {handler,calls}=mockHandler();
  const ask=await handler(envelope('SetReminderIntent'));
  assert.match(speech(ask),/Would you like me to set/);
  assert.equal(ask.response.shouldEndSession,false);assert.equal(calls.length,0);
  const result=await handler(envelope('AMAZON.YesIntent',ask.sessionAttributes));
  assert.match(speech(result),/Done/);assert.equal(calls.length,1);
  assert.match(speech(await handler(envelope('AMAZON.NoIntent',ask.sessionAttributes))),/no reminder/);
  assert.equal(calls.length,1);
});
test('rejects expired or altered pending reminder',async()=>{
  const {handler,calls}=mockHandler();
  const ask=await handler(envelope('SetReminderIntent'));
  const attrs=ask.sessionAttributes;
  attrs.pending.label='Different bin';
  assert.match(speech(await handler(envelope('AMAZON.YesIntent',attrs))),/changed/);
  attrs.pending.expiresAt=+now-1;
  assert.match(speech(await handler(envelope('AMAZON.YesIntent',attrs))),/no reminder waiting/i);
  assert.equal(calls.length,0);
});
test('skips duplicate reminder and proposes following collection',async()=>{
  const p=plans(normalize(sample(),now),config,now)[0];
  const existing={status:'ON',trigger:payload(p,now).trigger,alertInfo:payload(p,now).alertInfo};
  assert.equal(sameReminder(existing,p),true);
  const {handler}=mockHandler({alerts:[existing]});
  const ask=await handler(envelope('SetReminderIntent'));
  assert.equal(ask.sessionAttributes.pending.collectionDate,'2027-01-06');
});
test('test reminder exercises display, without creating real reminder on demo mode',async()=>{
  const calls=[];
  const handler=createHandler({...config,provider:'demo'},{clock,makeReminderClient:()=>({list:async()=>[],create:async p=>calls.push(p)})});
  assert.match(speech(await handler(envelope('TomorrowIntent'))),/^Demo data/);
  assert.match(speech(await handler(envelope('SetReminderIntent'))),/Demo mode/);
  const ask=await handler(envelope('TestReminderIntent'));
  assert.equal(calls.length,0);
  await handler(envelope('AMAZON.YesIntent',ask.sessionAttributes));
  assert.equal(calls[0].kind,'test');
  assert.equal(payload(calls[0],now).trigger.offsetInSeconds,60);
});
test('permission card on denied API and skill ID mismatch',async()=>{
  const {handler}=mockHandler({makeReminderClient:()=>{throw Object.assign(Error(),{code:'permission'});}});
  const r=await handler(envelope('SetReminderIntent'));
  assert.equal(r.response.card.type,'AskForPermissionsConsent');
  const bad=envelope('TomorrowIntent');bad.context.System.application.applicationId='wrong';
  assert.match(speech(await handler(bad)),/not authorised/);
});
test('provider uses fixed origin, ETag, and cached stale flag on error',async()=>{
  let t=+now;const calls=[];
  const f=async(url,opts)=>{
    calls.push({url,opts});
    if(calls.length===1) return new Response(JSON.stringify(sample()),{status:200,headers:{ETag:'"abc"'}});
    if(calls.length===2) return new Response(null,{status:304});
    return new Response('{}',{status:503,headers:{'Retry-After':'120'}});
  };
  const get=createProvider(config,{clock:()=>new Date(t),fetchImpl:f});
  await get();await get();assert.equal(calls.length,1);
  assert.match(calls[0].url,/^https:\/\/whenisbins\.com\/v1\/schedules\//);
  t+=301000;await get();assert.equal(calls[1].opts.headers['If-None-Match'],'"abc"');
  t+=301000;assert.equal((await get()).stale,true);assert.equal((await get()).stale,true);assert.equal(calls.length,3);
});
test('reminders reject untrusted host, use verified Alexa endpoint',async()=>{
  assert.throws(()=>reminderClient({context:{System:{apiEndpoint:'https://example.com',apiAccessToken:'abc'}}}));
  const calls=[];
  const client=reminderClient({context:{System:{apiEndpoint:'https://api.eu.amazonalexa.com',apiAccessToken:'abc'}}},async(url,opts)=>{
    calls.push({url,opts});return new Response(JSON.stringify(opts.method==='GET'?{alerts:[]}:{alertToken:'one'}),{status:200});
  });
  assert.deepEqual(await client.list(),[]);
  assert.equal(await client.create({kind:'test',label:'Test',announcement:'Test'},now),'one');
  assert.equal(calls[0].url,'https://api.eu.amazonalexa.com/v1/alerts/reminders');
  assert.equal(calls[1].opts.headers.Authorization,'Bearer abc');
});
