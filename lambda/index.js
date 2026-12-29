'use strict';
const {loadConfig}=require('./config');
const {createHandler,querySchedule,reply}=require('./skill');
let handler;
exports.handler=async event=>{
  try {
    if(!handler) handler=createHandler(loadConfig());
    return await handler(event);
  } catch {return reply('Bin Buddy is not configured correctly. Please check its private settings.');}
};
exports.createHandler=createHandler;
exports.querySchedule=querySchedule;
