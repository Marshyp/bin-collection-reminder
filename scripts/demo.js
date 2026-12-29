'use strict';
const {createHandler}=require('../lambda');
const config={provider:'demo',reminderTime:'19:00',gardenWasteSubscribed:false,enableTestReminder:true};
const handler=createHandler(config);
(async()=>{
  for(const name of ['NextCollectionIntent','TomorrowIntent','UpcomingIntent','SetReminderIntent']){
    const result=await handler({request:{type:'IntentRequest',intent:{name}}});
    console.log(name+': '+result.response.outputSpeech.text);
  }
})().catch(()=>{process.exitCode=1;});
