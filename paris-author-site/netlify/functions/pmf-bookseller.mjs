import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import tradeLedger from "../lib/pmf-trade-ledger.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import mail from "../lib/pmf-wholesale-email.js";
import network from "../lib/pmf-network.js";
import {randomUUID} from "node:crypto";
const {get,validId}=auth;
const now=()=>new Date().toISOString();
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
const outreach=["Sent","Replied","Follow-up Needed","Not a Fit","Waitlisted","Ready"];
const requestTypes=network.REQUESTS;
const requestStates=["New","In review","Resolved","Declined"];
const fail=(status,error)=>admin.json(status,{error});
const ok=(data,headers={})=>admin.json(200,data,headers);
async function all(h,prefix){
 let cursor,rows=[],pages=0;
 do{const r=await h.list({prefix,...(cursor?{cursor}:{})});for(const b of r.blobs||[]){const v=await get(h,b.key);if(v)rows.push(v);}cursor=r.cursor;if(++pages>100&&cursor)throw Error("Pagination limit");}while(cursor);
 return rows.sort((a,b)=>String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
}
function profile(raw){
 const p={organization:clean(raw.organization,150),contact:clean(raw.contact,150),email:clean(raw.email,254).toLowerCase(),address:clean(raw.address,500),kind:clean(raw.kind,30)};
 if(!p.organization||!p.contact||!mail.validEmail(p.email)||!p.address||!["Bookstore","Library","Other retailer"].includes(p.kind))throw Error("Enter organization, contact, business email, address and organization type.");
 return {...p,...network.profileExtras(raw)};
}
function httpsUrl(v,square=false){if(!v)return "";try{const u=new URL(v);if(u.protocol!=="https:"||u.username||u.password)throw Error();if(square&&!["square.link","square.site","squareup.com"].some(x=>u.hostname===x||u.hostname.endsWith("."+x)))throw Error();return u.href;}catch{throw Error("Enter a valid HTTPS "+(square?"Square ":"")+"link.");}}
const readVersion=(h,k)=>h.getWithMetadata(k,{type:"json",consistency:"strong"});
const writeVersion=async(h,k,value,etag)=>Boolean((await h.setJSON(k,value,{onlyIfMatch:etag})).modified);
const withoutKey=p=>{const {keyHash,...rest}=p;return rest;};
async function orderView(h,o){const x=await get(h,"bookseller-order-meta/"+o.id)||{};return {id:o.id,createdAt:o.createdAt,updatedAt:o.updatedAt,status:o.status,quantity:o.quantity,discount:o.discount,subtotalCents:o.subtotalCents,lines:o.lines,invoiceUrl:x.invoiceUrl||"",tracking:x.tracking||""};}
async function handler(e){
 if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");
 if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid request origin.");
 if((e.body||"").length>24000)return fail(413,"Request too large.");
 try{
  const h=await catalog.store(e),isAdmin=admin.authorized(e),p=await auth.session(e,h);
  if(e.httpMethod==="GET"){
   const mode=e.queryStringParameters?.mode;
   if(mode==="admin"){
    if(!isAdmin)return fail(401,"Author sign-in required.");
    const [partners,applications,requests,orders,resources]=await Promise.all(["bookseller-partners/","bookseller-applications/","bookseller-requests/","wholesale-orders/","bookseller-resources/"].map(x=>all(h,x)));
    return ok({partners:partners.map(withoutKey),applications,requests,orders:await Promise.all(orders.map(async o=>({...await orderView(h,o),organization:o.organization,email:o.email,partnerId:o.partnerId||null}))),resources});
   }
   if(mode==="resources")return ok({resources:(await all(h,"bookseller-resources/")).filter(r=>r.published)});
   if(!p)return ok({partner:null,orders:[],requests:[]});
   const orders=(await all(h,"wholesale-orders/")).filter(o=>auth.owns(p,o));
   return ok({partner:auth.publicPartner(p),orders:await Promise.all(orders.map(o=>orderView(h,o))),requests:(await all(h,"bookseller-requests/")).filter(r=>r.partnerId===p.id).map(({internalNotes,...r})=>r)});
  }
  let b;try{b=JSON.parse(e.body||"{}");if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return fail(400,"Invalid request.");}
  if(b.action==="logout")return ok({partner:null},{"Set-Cookie":auth.clearCookie()});
  if(b.action==="apply"){
   if(b.website)return fail(400,"Invalid request.");
   const a={...profile(b),id:randomUUID(),status:"Pending Review",createdAt:now()};
   await h.setJSON("bookseller-applications/"+a.id,a);
   return ok({reference:a.id});
  }
  if(b.action==="login"){
   if(!auth.ready())return fail(503,"Bookseller sign-in is not configured.");
   const id=clean(b.id,36),key=clean(b.key,64);
   const account=validId(id)?await get(h,"bookseller-partners/"+id):null;
   if(!auth.verifyKey(account,key))return fail(401,"Incorrect account ID or access key.");
   return ok({partner:auth.publicPartner(account)},{"Set-Cookie":auth.cookie(account)});
  }
  if(b.action==="profile"||b.action==="request"){
   if(!p)return fail(401,"Sign in to your bookseller account.");
   if(b.action==="profile"){
    const entry=await readVersion(h,"bookseller-partners/"+p.id);
    if(!entry||entry.data.status!=="Active"||entry.data.keyHash!==p.keyHash)return fail(401,"Sign in again.");
    const updated={...entry.data,contact:clean(b.contact,150),address:clean(b.address,500),updatedAt:now()};
    if(!updated.contact||!updated.address)return fail(400,"Contact and shipping address are required.");
    if(!await writeVersion(h,"bookseller-partners/"+p.id,updated,entry.etag))return fail(409,"Profile changed. Refresh and retry.");return ok({partner:auth.publicPartner(updated)});
   }
   const type=b.type,title=clean(b.title,150),message=clean(b.message,2000);
   if(!requestTypes.includes(type)||!title||!message)return fail(400,"Enter a request subject and details.");
   const r={id:randomUUID(),partnerId:p.id,organization:p.organization,type,title,message,eventType:network.EVENTS.includes(b.eventType)?b.eventType:"",status:"New",thread:[],createdAt:now()};
   await h.setJSON("bookseller-requests/"+r.id,r);return ok({reference:r.id});
  }
  if(b.action==="threadMessage"){
   const key="bookseller-requests/"+b.id,entry=validId(b.id)?await readVersion(h,key):null,r=entry?.data,message=clean(b.message,2000);
   if(!r||(!isAdmin&&(!p||p.id!==r.partnerId)))return fail(404,"Request not found.");
   if(!message)return fail(400,"Enter a message.");if((r.thread||[]).length>=100)return fail(409,"Thread limit reached; start another request.");
   if(!await writeVersion(h,key,{...r,thread:[...(r.thread||[]),{role:isAdmin?"Author":"Bookseller",message,at:now()}],updatedAt:now()},entry.etag))return fail(409,"Thread changed; refresh and retry.");return ok({ok:true});
  }
  if(!isAdmin)return fail(401,"Author sign-in required.");
  if(b.action==="applicationStatus"){
   const key="bookseller-applications/"+b.id,entry=validId(b.id)?await readVersion(h,key):null,a=entry?.data;
   if(!a||a.status==="Approved"||!network.APPLICATION.includes(b.status))return fail(400,"Invalid application status.");
   if(!await writeVersion(h,key,{...a,status:b.status,reviewNotes:clean(b.reviewNotes,2000),updatedAt:now()},entry.etag))return fail(409,"Application changed.");return ok({ok:true});
  }
  if(b.action==="approve"||b.action==="createPartner"){
   let a;
   if(b.action==="approve"){
    a=validId(b.id)?await get(h,"bookseller-applications/"+b.id):null;
    if(!a||!["Pending","Pending Review","Additional Information Required","Waitlisted"].includes(a.status))return fail(409,"Application is not pending.");
   }else a=profile(b);
   if(!auth.ready())return fail(503,"Configure the existing session secret first.");
   const key=auth.issueKey(),id=b.action==="approve"?a.id:randomUUID();
   if(await get(h,"bookseller-partners/"+id))return fail(409,"Account already exists. Rotate the key instead.");
   const partner={...profile(a),id,status:"Active",approvedMethods:["Direct wholesale","Ingram distribution"],keyHash:auth.digest(key),outreach:"Ready",notes:"",followUp:"",createdAt:now()};
   if(!(await h.setJSON("bookseller-partners/"+id,partner,{onlyIfNew:true})).modified)return fail(409,"Account already created. Refresh and rotate if needed.");
   if(b.action==="approve")await h.setJSON("bookseller-applications/"+a.id,{...a,status:"Approved",partnerId:id});
   return ok({id,key});
  }
  if(b.action==="decline"){
   const a=validId(b.id)?await get(h,"bookseller-applications/"+b.id):null;
   if(!a||!["Pending","Pending Review","Additional Information Required","Waitlisted"].includes(a.status))return fail(409,"Application is not pending.");
   await h.setJSON("bookseller-applications/"+a.id,{...a,status:"Declined"});return ok({ok:true});
  }
  if(b.action==="partnerUpdate"||b.action==="rotate"){
   const entry=validId(b.id)?await readVersion(h,"bookseller-partners/"+b.id):null;
   const a=entry?.data;
   if(!a)return fail(404,"Partner not found.");
   if(b.action==="rotate"){
    const key=auth.issueKey();if(!await writeVersion(h,"bookseller-partners/"+a.id,{...a,keyHash:auth.digest(key),updatedAt:now()},entry.etag))return fail(409,"Account changed. Refresh and retry.");return ok({id:a.id,key});
   }
   if(!["Active","Suspended","Inactive"].includes(b.status)||!outreach.includes(b.outreach))return fail(400,"Invalid status.");
   const followUp=clean(b.followUp,10);
   if(followUp&&!/^\d{4}-\d{2}-\d{2}$/.test(followUp))return fail(400,"Invalid follow-up date.");
   if(!await writeVersion(h,"bookseller-partners/"+a.id,{...a,status:b.status,approvedMethods:network.select(b.approvedMethods??a.approvedMethods??["Direct wholesale","Ingram distribution"],network.METHODS).filter(x=>x==="Direct wholesale"||x==="Ingram distribution"),outreach:b.outreach,notes:clean(b.notes,3000),followUp,updatedAt:now()},entry.etag))return fail(409,"Account changed. Refresh and retry.");return ok({ok:true});
  }
  if(b.action==="requestUpdate"){
   const r=validId(b.id)?await get(h,"bookseller-requests/"+b.id):null;
   if(!r||!requestStates.includes(b.status))return fail(400,"Invalid request or status.");
   const entry=await readVersion(h,"bookseller-requests/"+r.id);if(!entry||!await writeVersion(h,"bookseller-requests/"+r.id,{...entry.data,status:b.status,reply:clean(b.reply,2000),eventDate:clean(b.eventDate,40),updatedAt:now()},entry.etag))return fail(409,"Request changed; refresh and retry.");return ok({ok:true});
  }
  if((b.action==="orderMeta"||b.action==="linkOrder")&&validId(b.id)&&catalog.isProductionDeploy(e)&&await tradeLedger.ready()&&await tradeLedger.get(b.id))return fail(409,"This order is managed in Wholesale Operations. Use that workflow rather than a second invoice or account association.");
  if(b.action==="orderMeta"){
   const o=validId(b.id)?await get(h,"wholesale-orders/"+b.id):null;
   if(!o)return fail(404,"Order not found.");
   const invoiceUrl=httpsUrl(clean(b.invoiceUrl,2000),true),invoice=await get(h,"trade-invoices/"+o.id);if(invoice?.status==="Issued"&&invoice.source==="legacy"&&invoice.issuedUrl!==invoiceUrl)return fail(409,"An issued billing copy is attached to the existing Square record. Reconcile before changing that link.");
   await h.setJSON("bookseller-order-meta/"+o.id,{invoiceUrl,tracking:clean(b.tracking,300),updatedAt:now()});
   return ok({ok:true});
  }
  if(b.action==="linkOrder"){
   const o=validId(b.id)?await get(h,"wholesale-orders/"+b.id):null;
   const a=validId(b.partnerId)?await get(h,"bookseller-partners/"+b.partnerId):null;
   if(!o||!a||o.partnerId||String(o.email).toLowerCase()!==a.email)return fail(409,"Only an unlinked order with a matching verified business email can be linked.");
   await h.setJSON("wholesale-orders/"+o.id,{...o,partnerId:a.id});return ok({ok:true});
  }
  if(b.action==="resourceSave"){
   const id=b.id&&validId(b.id)?b.id:randomUUID(),prior=await get(h,"bookseller-resources/"+id),title=clean(b.title,150),type=b.type;
   if(!title||!["Marketing","Announcement","Release"].includes(type))return fail(400,"Enter a title and resource type.");
   await h.setJSON("bookseller-resources/"+id,{id,title,type,description:clean(b.description,2000),url:httpsUrl(clean(b.url,2000)),published:b.published===true,createdAt:prior?.createdAt||now(),updatedAt:now()});return ok({ok:true});
  }
  if(b.action==="resourceDelete"&&validId(b.id)){await h.delete("bookseller-resources/"+b.id);return ok({ok:true});}
  return fail(400,"Unknown action.");
 }catch(err){if(err instanceof Error&&/^(Enter |Invalid follow-up)/.test(err.message))return fail(400,err.message);console.error("Bookseller operation failed",err?.name);return fail(503,"Bookseller service unavailable. Try again.");}
}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};
