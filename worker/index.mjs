import skill from '../lambda/skill.js';
import settings from '../lambda/settings.js';
import {createVerifier} from './auth.mjs';

const {createHandler}=skill;
const {parseConfig}=settings;
const SKILL_ID=/^amzn1\.ask\.skill\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function json(value,status=200){
  return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function createWorker({verify=createVerifier(),makeHandler=createHandler}={}){
  let handler,prev;
  return {
    async fetch(request,env){
      const path=new URL(request.url).pathname;
      if(request.method==='GET'&&path==='/health')return json({status:'ok'});
      if(path!=='/alexa')return json({error:'Not found'},404);
      if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST','Cache-Control':'no-store'}});
      if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Bad request'},400);
      try{
        if(typeof env.ALEXA_SKILL_ID!=='string'||!SKILL_ID.test(env.ALEXA_SKILL_ID))return json({error:'Service not configured'},503);
        const event=await verify(request,env.ALEXA_SKILL_ID);
        const config=parseConfig(env);
        const fingerprint=JSON.stringify(config);
        if(!handler||prev!==fingerprint){
          handler=makeHandler(config);
          prev=fingerprint;
        }
        return json(await handler(event));
      }catch{
        // Do not expose raw requests, tokens, settings, or detailed errors
        // to clients or logs. Fail closed on authentication exceptions.
        return json({error:'Bad request'},400);
      }
    }
  };
}
export default createWorker();
