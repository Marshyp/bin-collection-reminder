'use strict';
const {ZONE,addDays,isoAtLondon,londonDay,sayDate,sayTime}=require('./dates');
const PERMISSION='alexa::alerts:reminders:skill:readwrite';
const HOSTS=new Set(['https://api.amazonalexa.com','https://api.eu.amazonalexa.com','https://api.fe.amazonalexa.com']);
const escapeXml=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
const listNames=names=>new Intl.ListFormat('en-GB',{style:'long',type:'conjunction'}).format(names);
function shortLabel(names) {
  const colours=names.map(n=>n.match(/^(blue|black|grey|gray|green|brown|red|yellow|purple|orange|white) (?:waste )?bins?$/i)?.[1]);
  if (colours.every(Boolean)) {
    const label=colours.map(x=>x.toLowerCase()).join(' + ')+(colours.length===1?' bin':' bins');
    return label[0].toUpperCase()+label.slice(1);
  }
  return names.join(' + ');
}
function plans(schedule, config, now) {
  if (schedule.demo || schedule.stale || !['published_calendar','next_collection_only'].includes(schedule.confidence)) return [];
  const output=[];
  for (const day of schedule.days) {
    const names=day.services.filter(s=>!s.subscription||config.gardenWasteSubscribed).map(s=>s.name);
    if (!names.length) continue;
    const reminderDay=addDays(day.date,-1);
    let instant;
    try {instant=isoAtLondon(reminderDay,config.reminderTime);} catch {continue;}
    if (+instant<=+now+60000 || day.date>addDays(londonDay(now),28)) continue;
    const label=shortLabel(names);
    output.push({kind:'collection',collectionDate:day.date,reminderDay,time:config.reminderTime,instant:instant.toISOString(),label,
      announcement:'Put out '+listNames(names)+' for collection tomorrow.'});
  }
  return output;
}
function payload(plan,now) {
  const label=plan.label;
  return {
    requestTime:now.toISOString(),
    trigger:plan.kind==='test'?{type:'SCHEDULED_RELATIVE',offsetInSeconds:60}:{type:'SCHEDULED_ABSOLUTE',scheduledTime:plan.reminderDay+'T'+plan.time+':00.000',timeZoneId:ZONE},
    alertInfo:{spokenInfo:{content:[{locale:'en-GB',text:label,ssml:'<speak>'+escapeXml(plan.announcement)+'</speak>'}]}},
    pushNotification:{status:'DISABLED'}
  };
}
function describePlan(plan) {
  if(plan.kind==='test') return 'a test reminder in one minute, not an actual bin collection';
  return 'a reminder at '+sayTime(plan.time)+' on '+sayDate(plan.reminderDay)+' to put out '+plan.label+' for collection on '+sayDate(plan.collectionDate);
}
function sameReminder(alert,plan) {
  if (alert.status!=='ON') return false;
  const label=alert.alertInfo?.spokenInfo?.content?.[0]?.text;
  if (label!==plan.label) return false;
  if (plan.kind==='test') return alert.trigger?.type==='SCHEDULED_RELATIVE';
  const when=alert.trigger?.scheduledTime;
  if (typeof when!=='string') return false;
  if (/Z$|[+-]\d\d:\d\d$/.test(when)) return Date.parse(when)===Date.parse(plan.instant);
  return alert.trigger?.timeZoneId===ZONE&&when.slice(0,16)===plan.reminderDay+'T'+plan.time;
}
class ReminderError extends Error { constructor(code){super(code);this.code=code;} }
function reminderClient(event,fetchImpl=fetch) {
  const system=event.context?.System||{};
  if (!HOSTS.has(system.apiEndpoint)||typeof system.apiAccessToken!=='string'||!system.apiAccessToken) throw new ReminderError('permission');
  const endpoint=system.apiEndpoint+'/v1/alerts/reminders';
  async function request(method,body) {
    const r=await fetchImpl(endpoint,{method,headers:{Authorization:'Bearer '+system.apiAccessToken,'Content-Type':'application/json',Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(3500)});
    if ([401,403].includes(r.status)) throw new ReminderError('permission');
    if (!r.ok) throw new ReminderError('api_error');
    return r.json();
  }
  return {
    list:async()=>{
      const result=await request('GET');
      if (!Array.isArray(result.alerts)) throw new ReminderError('api_error');
      return result.alerts;
    },
    create:async(plan,now)=>{
      const result=await request('POST',payload(plan,now));
      if (typeof result.alertToken!=='string'||!result.alertToken) throw new ReminderError('api_error');
      return result.alertToken;
    }
  };
}
module.exports={PERMISSION,plans,payload,describePlan,sameReminder,reminderClient,ReminderError};
