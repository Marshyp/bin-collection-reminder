'use strict';
const {londonDay,addDays,validDate} = require('./dates');
const API = 'https://whenisbins.com/v1';
const AGENT = 'bin-collection-reminder';
class ProviderError extends Error {
  constructor(code, message) { super(message); this.code=code; }
}
function cleanName(value) {
  if (typeof value!=='string') throw new ProviderError('bad_schedule','Invalid service name');
  const name=value.replace(/\s+/g,' ').trim();
  if (!name || name.length>160 || /[<>\x00-\x1f]/.test(name)) throw new ProviderError('bad_schedule','Invalid service name');
  return name;
}
function normalize(raw, now=new Date()) {
  if (!raw || raw.address_match!=='exact' || !Array.isArray(raw.collections) || !Array.isArray(raw.by_date))
    throw new ProviderError('bad_schedule','An exact property schedule is required.');
  if (raw.collections.length>100 || raw.by_date.length>100) throw new ProviderError('bad_schedule','Unexpected schedule size.');
  const collectionMeta=raw.collections.map(c => ({
    name:cleanName(c.name), wasteType:c.waste_type, subscription:c.subscription_required===true,
    complete:c.dates_complete===true, dates:Array.isArray(c.dates)?c.dates.filter(validDate):[]
  }));
  const days = new Map();
  for (const d of raw.by_date) {
    if (!validDate(d.date) || !Array.isArray(d.collections) || d.collections.length>100) throw new ProviderError('bad_schedule','Invalid collection day');
    const entry=days.get(d.date)||[];
    for (const c of d.collections) {
      const name=cleanName(c.name);
      const meta=collectionMeta.find(x=>x.name===name&&x.wasteType===c.waste_type&&x.dates.includes(d.date));
      if (!meta) throw new ProviderError('bad_schedule','Inconsistent service date');
      entry.push({name,wasteType:c.waste_type,subscription:c.subscription_required===true||meta.subscription});
    }
    days.set(d.date, entry);
  }
  const dayList=[...days].map(([date,services])=>({date,services:[...new Map(services.map(s=>[s.name+'|'+s.wasteType,s])).values()]}))
    .filter(d=>d.services.length).sort((a,b)=>a.date.localeCompare(b.date));
  const retrieved=Date.parse(raw.retrieved_at);
  const due=Date.parse(raw.refresh_due_at);
  const stale=!Number.isFinite(retrieved)||!Number.isFinite(due)||retrieved>+now+300000||due<=+now||due<retrieved;
  const today=londonDay(now);
  return {
    days:dayList.filter(d=>d.date>=today),
    complete:raw.date_completeness==='full_horizon'&&collectionMeta.length>0&&collectionMeta.every(c=>c.complete),
    confidence:raw.date_confidence||'unknown', stale, retrievedAt:raw.retrieved_at||null,
    partial:collectionMeta.some(c=>!c.complete||!c.dates.some(date=>date>=today)),
    demo:false
  };
}
function demoSchedule(now=new Date()) {
  const today=londonDay(now);
  return {demo:true,stale:false,complete:false,partial:false,confidence:'demo',retrievedAt:now.toISOString(),days:[
    {date:addDays(today,1),services:[{name:'Blue bin',wasteType:'recycling',subscription:false},{name:'Green bin',wasteType:'garden',subscription:false}]},
    {date:addDays(today,8),services:[{name:'Grey bin',wasteType:'refuse',subscription:false}]}
  ]};
}
function apiHeaders(token) {
  return {'X-Agent':AGENT,'Accept':'application/json',...(token?{Authorization:'Bearer '+token}:{})};
}
function propertyToken(id) {
  if (typeof id!=='string'||!/^(?:p:)?[A-Za-z0-9_-]{8,128}$/.test(id)) throw new ProviderError('configuration','Invalid property ID');
  return id.replace(/^p:/,'');
}
function createProvider(config,{fetchImpl=fetch,clock=()=>new Date()}={}) {
  let cache=null;
  let retryAt=0;
  return async function getSchedule() {
    const now=clock();
    if (config.provider==='demo') return demoSchedule(now);
    if (cache && +now-cache.checkedAt<5*60*1000) return normalize(cache.raw,now);
    if (+now<retryAt) {
      if (cache && +now-cache.checkedAt<24*3600000) return {...normalize(cache.raw,now),stale:true};
      throw new ProviderError('unavailable','The data provider has asked us to wait.');
    }
    try {
      const headers=apiHeaders(config.apiToken);
      if (cache?.etag) headers['If-None-Match']=cache.etag;
      const response=await fetchImpl(API+'/schedules/'+encodeURIComponent(propertyToken(config.propertyId)),{headers,redirect:'error',signal:AbortSignal.timeout(3500)});
      if (response.status===304 && cache) {
        cache.checkedAt=+now;
        return normalize(cache.raw,now);
      }
      if (response.status===404) throw new ProviderError('no_schedule','No stored schedule. Run property setup again.');
      if (!response.ok) {
        if ([429,503].includes(response.status)) {
          const wait=response.headers.get('retry-after');
          const seconds=Number(wait);
          const ms=wait!=null&&Number.isFinite(seconds)?seconds*1000:Date.parse(wait)-+now;
          retryAt=+now+Math.max(60000,Number.isFinite(ms)?ms:60000);
        }
        throw new ProviderError(response.status===401?'unauthorized':'unavailable','Council data provider is temporarily unavailable.');
      }
      const raw=await response.json();
      const schedule=normalize(raw,now);
      cache={raw,etag:response.headers.get('etag'),checkedAt:+now};
      return schedule;
    } catch(error) {
      if (error instanceof ProviderError && ['no_schedule','unauthorized','configuration','bad_schedule'].includes(error.code)) throw error;
      if (cache && +now-cache.checkedAt<24*3600000) return {...normalize(cache.raw,now),stale:true};
      throw new ProviderError('unavailable','Council data provider is temporarily unavailable.');
    }
  };
}
module.exports={createProvider,normalize,demoSchedule,propertyToken,apiHeaders,API,ProviderError};
