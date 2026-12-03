import { toLegacyEvent,fromLegacyResponse } from "../lib/pmf-v2-bridge.mjs";
import auth from "../lib/pmf-admin-auth.js";
import catalog from "../lib/pmf-store.js";
import trade from "../../trade-pricing.js";
import {randomUUID} from "node:crypto";
import mail from "../lib/pmf-wholesale-email.js";
import partnerAuth from "../lib/pmf-bookseller-auth.js";
import lifecycle from "../lib/pmf-wholesale-lifecycle.js";
import tradeLedger from "../lib/pmf-trade-ledger.js";
const {states,actions,OrderActionError,changeOrder}=lifecycle;
const clean=(s,max)=>typeof s==="string"&&s.trim().length<=max?s.trim():"";
async function handler(e){
 if(e.httpMethod==="GET"&&!auth.authorized(e))return auth.json(401,{error:"Sign in to view wholesale orders."});
 if(e.httpMethod==="POST"&&!auth.sameOrigin(e))return auth.json(403,{error:"Invalid request origin."});
 if(!["GET","POST"].includes(e.httpMethod))return auth.json(405,{error:"Method not allowed."});
 try{
  const handle=await catalog.store(e);
  if(e.httpMethod==="GET"){let cursor,orders=[],pages=0;do{const r=await handle.list({prefix:"wholesale-orders/",...(cursor?{cursor}:{})});for(const b of r.blobs||[]){const v=await handle.get(b.key,{type:"json",consistency:"strong"});if(v){const notification=await handle.get("wholesale-email/"+v.id,{type:"json",consistency:"strong"});orders.push({...v,notification:notification||null});}}cursor=r.cursor;pages++;}while(cursor&&pages<20);orders.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return auth.json(200,{orders,emailConfigured:catalog.isProductionDeploy(e)&&Boolean(mail.config())});}
  if((e.body||"").length>24000)return auth.json(413,{error:"Request too large."});
  let raw;try{raw=JSON.parse(e.body||"{}");}catch{return auth.json(400,{error:"Invalid request."});}
  if(!raw||typeof raw!=="object")return auth.json(400,{error:"Invalid request."});
  if(actions.includes(raw.action)){const denied=auth.reject(e);if(denied)return denied;if(raw.action==="delete"&&catalog.validId(raw.id)&&(await handle.get("trade-invoices/"+raw.id,{type:"json",consistency:"strong"})))return auth.json(409,{error:"Orders with billing records must be retained."});if(catalog.validId(raw.id)&&catalog.isProductionDeploy(e)&&await tradeLedger.ready()&&await tradeLedger.get(raw.id))return auth.json(409,{error:"This order is managed in Wholesale Operations. Do not change its status or archive it here."});try{return auth.json(200,await changeOrder(handle,raw,{validId:catalog.validId}));}catch(err){if(err instanceof OrderActionError)return auth.json(err.status,{error:err.message});throw err;}}
  if(raw.action!==undefined)return auth.json(400,{error:"Invalid order action."});
  if(raw.website)return auth.json(400,{error:"Invalid request."});
  const partner=raw.partnerOrder===true?await partnerAuth.session(e,handle):null;
  if(raw.partnerOrder===true&&!partner)return auth.json(401,{error:"Sign in again before submitting a partner order."});
  if(partner&&!(partner.approvedMethods??["Direct wholesale"]).includes("Direct wholesale"))return auth.json(403,{error:"Direct wholesale is not approved for this account."});
  const organization=partner?.organization||clean(raw.organization,150),contact=partner?.contact||clean(raw.contact,150),email=partner?.email||clean(raw.email,254),address=partner?.address||clean(raw.address,500),notes=clean(raw.notes,1000);
  if(!organization||!contact||!address||!mail.validEmail(email))return auth.json(400,{error:"Enter your organization, contact, email and shipping address."});
  if(!Array.isArray(raw.items)||!raw.items.length||raw.items.length>100)return auth.json(400,{error:"Choose eligible titles."});
  const products=await catalog.list(handle,{...(raw.channel==="bookseller"?{tradeOnly:true}:{classicTradeOnly:true}),production:catalog.isProductionDeploy(e)}),byId=new Map(products.filter(trade.eligible).map(p=>[p.id,p])),seen=new Set(),items=[];
  for(const i of raw.items){if(!i||!byId.has(i.id)||seen.has(i.id)||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>10000)return auth.json(400,{error:"Invalid title or quantity."});seen.add(i.id);const p=byId.get(i.id);items.push({id:p.id,title:p.title,format:p.format,sku:p.sku,quantity:i.quantity,wholesaleMsrpCents:p.wholesaleMsrpCents??null,wholesaleResaleCents:p.wholesaleResaleCents??null});}
  const q=trade.quote(items);if(q.quantity>10000)return auth.json(400,{error:"Order limit is 10,000 copies per request."});
  const id=randomUUID(),now=new Date().toISOString(),order={id,...(partner?{partnerId:partner.id}:{}),organization,contact,email,address,notes,purchaseOrder:clean(raw.purchaseOrder,100),...q,status:states[0],createdAt:now,updatedAt:now};
  await handle.setJSON("wholesale-orders/"+id,order);
  // Never reject or duplicate a successfully stored request because email failed.
  let notification={owner:"failed",customer:"failed"};
  try{notification=await mail.notify(order,{production:catalog.isProductionDeploy(e)});await handle.setJSON("wholesale-email/"+id,{...notification,attemptedAt:new Date().toISOString()});}catch{console.error("Wholesale email status could not be recorded");}
  return auth.json(201,{id,confirmationEmailAccepted:notification.customer==="accepted"});
 }catch(err){console.error("Wholesale order request failed",err?.name);return auth.json(503,{error:"Wholesale requests are temporarily unavailable."});}
}
export default async function(request,context){return fromLegacyResponse(await handler(await toLegacyEvent(request,context)));}

export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:12,aggregateBy:["ip","domain"]}};
