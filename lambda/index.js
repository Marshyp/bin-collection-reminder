'use strict';
const {loadConfig}=require('./config');
const {createProvider}=require('./provider');
const {londonDay,addDays,sayDate,validDate}=require('./dates');
const {PERMISSION,plans,describePlan,sameReminder,reminderClient}=require('./reminders');

const formatter = new Intl.ListFormat('en-GB',{style:'long',type:'conjunction'});
function reply(speech,{card,session,reprompt}={}) {
  const result={version:'1.0',response:{outputSpeech:{type:'PlainText',text:speech},shouldEndSession:!reprompt}};
  if(card) result.response.card=card;
  if(reprompt) result.response.reprompt={outputSpeech:{type:'PlainText',text:reprompt}};
  if(session) result.sessionAttributes=session;
  return result;
}
const help=()=>reply('Ask me what bins are due tomorrow, when the next collection is, or when a particular bin is collected. To set a reminder, say set a bin reminder.');
function card(content){return {type:'Simple',title:'Bin Buddy',content};}
function permissionReply(){return reply('Please grant Bin Buddy permission to manage reminders in the Alexa app, then ask me again.',{card:{type:'AskForPermissionsConsent',permissions:[PERMISSION]}});}
function describeDay(day,config) {
  return sayDate(day.date)+': '+formatter.format(day.services.map(s=>s.name+(s.subscription&&!config.gardenWasteSubscribed?' if subscribed':'')));
}
function querySchedule(schedule,config,intent,now) {
  let days=schedule.days;
  if(intent.name==='TomorrowIntent') days=days.filter(d=>d.date===addDays(londonDay(now),1));
  if(intent.name==='TodayIntent') days=days.filter(d=>d.date===londonDay(now));
  if(intent.name==='DateIntent') {
    const date=intent.slots?.Date?.value;
    if(!validDate(date)) return reply('Please ask for a specific date, such as next Monday.');
    days=days.filter(d=>d.date===date);
  }
  if(intent.name==='BinIntent') {
    const slot=intent.slots?.Bin;
    const resolved=slot?.resolutions?.resolutionsPerAuthority?.find(a=>a.status?.code==='ER_SUCCESS_MATCH')?.values?.[0]?.value?.name;
    const value=(resolved||slot?.value)?.toLowerCase()?.trim();
    if(!value) return reply('Which bin? Try asking when the blue bin is collected.');
    const exact=new Set([value,value+' bin',value+' bins']);
    days=days.map(d=>({...d,services:d.services.filter(s=>exact.has(s.name.toLowerCase())||s.wasteType===value||s.name.toLowerCase().split(/\W+/).includes(value))})).filter(d=>d.services.length);
  }
  const selected=days.slice(0,intent.name==='UpcomingIntent'?4:1);
  const lead=schedule.demo?'Demo data, not your actual collections. ':schedule.stale?'The council data is cached and may be out of date. ':schedule.confidence==='council_projection'?'These are projected dates; holiday changes may be missing. ':'';
  const note=schedule.partial?' Some services have missing dates.':'';
  const suffix=!schedule.demo&&!schedule.complete?' The available schedule may not cover every collection.':'';
  if(!selected.length) return reply(lead+'There is no matching collection listed in the available dates. Check the council if you are unsure.'+note+suffix);
  const text=selected.map(d=>describeDay(d,config)).join('. ')+'.';
  return reply(lead+text+note+suffix,{card:card(lead+selected.map(d=>describeDay(d,config)).join('\n')+note+suffix)});
}
function createHandler(config,{fetchImpl=fetch,clock=()=>new Date(),provider=createProvider(config,{fetchImpl,clock}),makeReminderClient=event=>reminderClient(event,fetchImpl)}={}) {
  return async event=>{
    const request=event?.request||{};
    const appId=event?.context?.System?.application?.applicationId;
    if(config.skillId && (appId!==config.skillId || (event.session?.application?.applicationId&&event.session.application.applicationId!==config.skillId))) {
      return reply('This request is not authorised.');
    }
    if(request.type==='SessionEndedRequest') return {version:'1.0',response:{}};
    const intent=request.intent||{};
    const now=clock();
    try {
      if(request.type==='LaunchRequest') return querySchedule(await provider(),config,{name:'NextCollectionIntent'},now);
      if(request.type!=='IntentRequest') return help();
      if(['AMAZON.StopIntent','AMAZON.CancelIntent'].includes(intent.name)) return reply('Goodbye.');
      if(['AMAZON.HelpIntent','AMAZON.FallbackIntent'].includes(intent.name)) return help();
      if(intent.name==='AMAZON.NoIntent') return reply('Okay, no reminder has been set.');
      if(intent.name==='AMAZON.YesIntent'){
        const pending=event.session?.attributes?.pending;
        if(!pending||!['collection','test'].includes(pending.kind)||!Number.isFinite(pending.expiresAt)||pending.expiresAt<+now||pending.expiresAt>+now+120000) return reply('There is no reminder waiting for confirmation.');
        let plan;
        if(pending.kind==='test'){
          if(!config.enableTestReminder) return reply('Test reminders are disabled.');
          plan={kind:'test',label:'Bin Buddy test',announcement:'This is a Bin Buddy test reminder. No bins are due based on this test.'};
        } else {
          plan=plans(await provider(),config,now).find(p=>p.collectionDate===pending.collectionDate&&p.instant===pending.instant&&p.label===pending.label&&p.announcement===pending.announcement);
          if(!plan) return reply('The schedule or reminder time has changed. Please ask me to set a reminder again.');
        }
        const client=makeReminderClient(event);
        if((await client.list()).some(a=>sameReminder(a,plan))) return reply('That reminder is already set.');
        await client.create(plan,now);
        return reply('Done. I have set '+describePlan(plan)+'.');
      }
      if(['SetReminderIntent','TestReminderIntent'].includes(intent.name)){
        let plan;
        let partial=false;
        if(intent.name==='TestReminderIntent'){
          if(!config.enableTestReminder) return reply('Test reminders are disabled.');
          plan={kind:'test',label:'Bin Buddy test',announcement:'This is a Bin Buddy test reminder. No bins are due based on this test.'};
        } else {
          const schedule=await provider();
          if(schedule.demo) return reply('Demo mode cannot schedule real collections. Say set a test reminder to try the Echo Spot.');
          if(schedule.stale||!['published_calendar','next_collection_only'].includes(schedule.confidence)) return reply('I cannot safely schedule a reminder from stale or unconfirmed dates. Please check the council and try again.');
          partial=schedule.partial;
          const candidate=plans(schedule,config,now);
          if(!candidate.length) return reply('No eligible evening-before reminder is available in the next 28 days.');
          const alerts=await makeReminderClient(event).list();
          plan=candidate.find(p=>!alerts.some(a=>sameReminder(a,p)));
          if(!plan) return reply('All available eligible reminders are already set.');
        }
        if(intent.name==='TestReminderIntent') await makeReminderClient(event).list();
        return reply('Would you like me to set '+describePlan(plan)+'?'+(partial?' Some services have missing dates.':''),{session:{pending:{...plan,expiresAt:+now+120000}},reprompt:'Say yes to set the reminder, or no to cancel.'});
      }
      if(['NextCollectionIntent','TodayIntent','TomorrowIntent','DateIntent','BinIntent','UpcomingIntent'].includes(intent.name))
        return querySchedule(await provider(),config,intent,now);
      return help();
    }catch(error){
      if(error.code==='permission') return permissionReply();
      if(error.code==='no_schedule') return reply('No current collection schedule is saved. Please run the property setup again.');
      if(error.code==='unauthorized') return reply('The collection provider credentials need attention.');
      // Do not emit property IDs, access tokens, URLs or raw provider errors to logs.
      return reply('I could not complete that request. Please try again later or check your council or Alexa reminders directly.');
    }
  };
}
let handler;
exports.handler=async event=>{
  try {
    if(!handler) handler=createHandler(loadConfig());
    return await handler(event);
  } catch {return reply('Bin Buddy is not configured correctly. Please check its private settings.');}
};
exports.createHandler=createHandler;
exports.querySchedule=querySchedule;
