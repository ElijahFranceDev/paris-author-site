import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import planner from "../lib/pmf-event-planning.js";
import {randomUUID} from "node:crypto";
const {get,validId}=auth,now=()=>new Date().toISOString(),fail=(s,error)=>admin.json(s,{error}),ok=x=>admin.json(200,x);
async function all(h,prefix){let cursor,rows=[],pages=0;do{const r=await h.list({prefix,...(cursor?{cursor}:{})});for(const b of r.blobs||[]){const x=await get(h,b.key);if(x)rows.push(x);}cursor=r.cursor;if(++pages>100&&cursor)throw Error("Limit");}while(cursor);return rows;}
async function handler(e){
 if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");
 if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid request origin.");
 if((e.body||"").length>24000)return fail(413,"Request too large.");
 try{
 const h=await catalog.store(e),a=e.queryStringParameters?.mode==="admin"&&admin.authorized(e),p=await auth.session(e,h);
 if(!a&&!p)return fail(401,"Sign in to the author portal or bookseller account.");
 if(e.httpMethod==="GET"){
  const rows=(await all(h,a?"network-events/":"network-events/"+p.id+"/")).filter(r=>planner.canRead(r,p,a)).sort((x,y)=>(x.date||"9999").localeCompare(y.date||"9999")||(x.start||"").localeCompare(y.start||""));
  const partners=a?(await all(h,"bookseller-partners/")).filter(x=>x.status==="Active").map(x=>({id:x.id,name:x.organization})):[];
  return ok({events:rows.map(x=>planner.view(x,a)),partners,admin:a});
 }
 let b;try{b=JSON.parse(e.body||"{}");if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return fail(400,"Invalid request.");}
 if(b.action==="create"){
  const partnerId=a?(b.partnerId||"author"):p.id;
  if(partnerId!=="author"&&!validId(partnerId))return fail(400,"Invalid partner.");
  const partner=partnerId==="author"?null:await get(h,"bookseller-partners/"+partnerId);
  if(partnerId!=="author"&&partner?.status!=="Active")return fail(400,"Choose an active partner.");
  const id=randomUUID(),r={id,partnerId,organization:partner?.organization||"P.M. France",...planner.fields(b),status:a?"Planning":"Proposed",tasks:planner.tasks(),privateDetails:a?planner.privateFields(b):{},createdAt:now(),updatedAt:now()};
  await h.setJSON("network-events/"+partnerId+"/"+id,r);return ok({id});
 }
 const partnerId=a?b.partnerId:p.id;
 if(!validId(b.id)||(partnerId!=="author"&&!validId(partnerId)))return fail(404,"Event not found.");
 const key="network-events/"+partnerId+"/"+b.id,entry=await h.getWithMetadata(key,{type:"json",consistency:"strong"}),r=entry?.data;
 if(!planner.canRead(r,p,a))return fail(404,"Event not found.");
 let next;
 if(b.action==="update"&&a){
  if(!planner.STATES.includes(b.status))return fail(400,"Invalid event status.");
  next={...r,...planner.fields(b),privateDetails:planner.privateFields(b),status:b.status};
  if(["Confirmed","Ready"].includes(next.status)){
   if(!next.date||!next.start||!next.end)return fail(400,"Enter a date, start and end before confirming.");
   const conflicts=(await all(h,"network-events/")).filter(x=>planner.conflict(next,x));
   if(conflicts.length&&b.overrideConflict!==true)return fail(409,"Another confirmed event overlaps in the same timezone. Review the schedule before overriding.");
  }
 }else if(b.action==="toggleTask"){
  const t=r.tasks.find(x=>x.id===b.taskId);
  if(!planner.canToggle(t,a)||["Completed","Cancelled","Declined"].includes(r.status))return fail(403,"This task cannot be edited.");
  next={...r,tasks:r.tasks.map(x=>x.id===b.taskId?{...x,done:b.done===true}:x)};
 }else if(b.action==="addTask"&&a){
  if(r.tasks.length>=100)return fail(400,"Task limit reached.");
  next={...r,tasks:[...r.tasks,{id:randomUUID(),...planner.taskFields(b),done:false}]};
 }else if(b.action==="partnerNote"&&!a){
  if(["Completed","Cancelled","Declined"].includes(r.status))return fail(409,"Event is closed.");
  const message=typeof b.message==="string"?b.message.trim().slice(0,2000):"";
  if(!message)return fail(400,"Enter a planning note.");
  if((r.messages||[]).length>=100)return fail(409,"Note limit reached.");
  next={...r,messages:[...(r.messages||[]),{role:"Bookseller",message,at:now()}]};
 }else if(b.action==="authorNote"&&a){
  const message=typeof b.message==="string"?b.message.trim().slice(0,2000):"";
  if(!message)return fail(400,"Enter a planning note.");
  if((r.messages||[]).length>=100)return fail(409,"Note limit reached.");
  next={...r,messages:[...(r.messages||[]),{role:"Author",message,at:now()}]};
 }else return fail(403,"Action not permitted.");
 next.updatedAt=now();if(!(await h.setJSON(key,next,{onlyIfMatch:entry.etag})).modified)return fail(409,"Event changed. Refresh and retry.");
 return ok({event:planner.view(next,a)});
 }catch(err){if(/^(Enter |Invalid )/.test(err?.message||""))return fail(400,err.message);console.error("Event planning failed",err?.name);return fail(503,"Event planning temporarily unavailable.");}
}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};
