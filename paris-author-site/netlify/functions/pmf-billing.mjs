import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import ledger from "../lib/pmf-trade-ledger.js";
import billing from "../lib/pmf-billing.js";
const {get,validId}=auth,ok=x=>admin.json(200,x),fail=(s,error)=>admin.json(s,{error});
async function handler(e){
 if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");
 if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid origin.");
 if((e.body||"").length>10000)return fail(413,"Request too large.");
 try{
 const h=await catalog.store(e),a=e.queryStringParameters?.mode==="admin"&&admin.authorized(e),p=await auth.session(e,h);
 if(!a&&!p)return fail(401,"Sign in required.");
 const id=e.queryStringParameters?.id;if(!validId(id))return fail(400,"Invalid order reference.");
 const o=await get(h,"wholesale-orders/"+id);if(!o||(!a&&!auth.owns(p,o)))return fail(404,"Order not found.");
 const prod=catalog.isProductionDeploy(e);if(prod&&!await ledger.ready())return fail(503,"Wholesale financial ledger unavailable. Billing is paused until it can be checked.");const r=prod?await ledger.get(id):null;
 if(r&&(!a&&r.partner_id!==p.id))return fail(404,"Order not found.");
 const meta=await get(h,"bookseller-order-meta/"+id),key="trade-invoices/"+id,entry=await h.getWithMetadata(key,{type:"json",consistency:"strong"}),d=entry?.data||null;
 if(e.httpMethod==="GET"){if(!a)return ok({invoice:d?.status==="Issued"?billing.view(d,o,r,meta):null});const source=billing.paymentSource(o,r,meta);return ok({invoice:billing.view(d,o,r,meta),order:{id:o.id,organization:o.organization,createdAt:o.createdAt,status:o.status,lines:(r?.quote?.lines||o.lines||[]).map(l=>({title:l.title,format:l.format,quantity:l.quantity,unitCents:l.unitCents})),subtotalCents:r?.quote?.subtotalCents??o.subtotalCents,shippingCents:r?.quote?.shippingChargeCents??null,taxCents:r?.quote?.taxCents??null,source:source.source,hasPayment:!!source.url||source.verifiedPaid,archived:!!o.archivedAt}});}
 if(!a)return fail(403,"Author access required.");
 let b;try{b=JSON.parse(e.body||"{}");if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return fail(400,"Invalid request.");}
 if(b.action==="saveDraft"){
  if(d?.status==="Issued")return fail(409,"An issued invoice copy is immutable. Reconcile changes in Square.");
  const next=billing.draft(o,r,b);const result=await h.setJSON(key,next,entry?{onlyIfMatch:entry.etag}:{onlyIfNew:true});if(!result.modified)return fail(409,"Invoice changed. Refresh and retry.");return ok({invoice:billing.view(next,o,r,meta)});
 }
 if(b.action==="issue"){
  if(d?.status==="Issued")return ok({invoice:billing.view(d,o,r,meta)});
  if(!entry)return fail(409,"Save a draft first.");
  const next=billing.issue(d,o,r,meta,b);const result=await h.setJSON(key,next,{onlyIfMatch:entry.etag});if(!result.modified)return fail(409,"Invoice changed. Refresh and retry.");return ok({invoice:billing.view(next,o,r,meta)});
 }
 return fail(400,"Unknown action.");
 }catch(err){if(/^(Enter |Invalid |Resolve )/.test(err?.message||""))return fail(400,err.message);console.error("Billing operation",err?.name);return fail(503,"Billing is temporarily unavailable.");}
}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};
