import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import ledger from "../lib/pmf-trade-ledger.js";
import summary from "../lib/pmf-order-summary.js";
const fail=(s,error)=>admin.json(s,{error});
async function handler(e){if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid origin.");if((e.body||"").length>4000)return fail(413,"Request too large.");try{
 const a=e.queryStringParameters?.mode==="admin"&&admin.authorized(e);
 const h=await catalog.store(e),p=a?null:await auth.session(e,h);
 if(!a&&!p)return fail(401,"Sign in required.");
 if(e.httpMethod==="POST"&&!a)return fail(403,"Author access required.");
 const id=e.queryStringParameters?.id;if(!auth.validId(id))return fail(400,"Invalid order reference.");
 const o=await auth.get(h,"wholesale-orders/"+id);if(!o||(!a&&!auth.owns(p,o)))return fail(404,"Order not found.");
 const prod=catalog.isProductionDeploy(e);if(prod&&!await ledger.ready())return fail(503,"Financial ledger unavailable. Cannot confirm order totals.");
 const managed=prod?await ledger.get(id):null;
 if(managed&&!a&&managed.partner_id!==p.id)return fail(404,"Order not found.");
 const issued=await auth.get(h,"trade-invoices/"+id),key="order-summary-charges/"+id,entry=await h.getWithMetadata(key,{type:"json",consistency:"strong"}),record=entry?.data||null;
 let order=summary.withCharges(o,record,managed,issued);
 if(e.httpMethod==="GET")return admin.json(200,{order:{...order,editable:a&&order.editable},version:a?entry?.etag||null:undefined});
 if(!order.editable)return fail(409,"Amounts are locked to the reviewed order or existing issued invoice, or this order is closed.");
 let b;try{b=JSON.parse(e.body||"{}");if(b.action!=="saveCharges")throw Error();}catch{return fail(400,"Invalid request.");}
 if((b.version??null)!==(entry?.etag??null))return fail(409,"Amounts changed. Refresh before saving.");
 let amounts;try{amounts=summary.charges(b);}catch(err){return fail(400,err.message);}
 const next={...amounts,updatedAt:new Date().toISOString()};
 const result=await h.setJSON(key,next,entry?{onlyIfMatch:entry.etag}:{onlyIfNew:true});
 if(!result.modified)return fail(409,"Amounts changed. Refresh before saving.");
 return admin.json(200,{order:summary.withCharges(o,next,managed,issued),version:result.etag||null});
 }catch(err){console.error("Order summary",err?.name);return fail(503,"Order summary unavailable.");}}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};