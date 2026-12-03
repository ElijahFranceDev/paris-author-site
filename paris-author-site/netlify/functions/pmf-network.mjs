import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import network from "../lib/pmf-network.js";
import trade from "../../trade-pricing.js";
import {randomUUID} from "node:crypto";
const {get,validId}=auth,now=()=>new Date().toISOString(),json=admin.json;
async function list(h,prefix){let cursor,rows=[],pages=0;do{const r=await h.list({prefix,...(cursor?{cursor}:{})});for(const b of r.blobs||[]){const x=await get(h,b.key);if(x)rows.push(x);}cursor=r.cursor;if(++pages>100&&cursor)throw Error("Limit");}while(cursor);return rows;}
const fail=(s,e)=>json(s,{error:e});
const ok=x=>json(200,x);
const csv=(name,rows)=>({statusCode:200,headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="'+name+'.csv"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"},body:network.csv(rows)});
async function audit(h,action,id){await h.setJSON("network-audit/"+randomUUID(),{action,subject:id||"",actor:"Author administrator",createdAt:now()});}
async function handler(e){
 if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");
 if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid request origin.");
 if((e.body||"").length>24000)return fail(413,"Request too large.");
 try{
 const h=await catalog.store(e),a=admin.authorized(e),p=await auth.session(e,h),mode=e.queryStringParameters?.mode;
 if(e.httpMethod==="GET"){
  if(mode==="directory"){
   const rows=await list(h,"network-directory/"),entries=await Promise.all(rows.map(async r=>network.directoryEntry(await get(h,"bookseller-partners/"+r.partnerId),r)));return ok({entries:entries.filter(Boolean).sort((x,y)=>Number(y.featured)-Number(x.featured)||x.name.localeCompare(y.name))});
  }
  if(mode==="catalogCsv"){
   if(!p&&!a)return fail(401,"Partner sign-in required for CSV export.");
   const products=await catalog.list(h,{tradeOnly:true,production:catalog.isProductionDeploy(e)});
   return csv("pmf-trade-catalog",[["Title","ISBN","SKU","Format","Series","Genre","Pages","Publication date","MSRP USD","Short description","Description","Distribution availability (manual)","Fulfillment estimate","Signed availability","Preorder interest","Content guidance"],...products.map(x=>{const m=x.tradeMetadata||{};return [x.title,m.isbn,x.sku,x.format,m.series,m.genre,m.pageCount,m.publicationDate,x.wholesaleMsrpCents==null?"":(x.wholesaleMsrpCents/100).toFixed(2),m.shortDescription,x.description,m.distributionAvailability,m.fulfillmentTime,m.signedAvailable?"Yes":"",x.preorder||x.comingSoon?"Interest only":"",m.contentGuidance];})]);
  }
  if(mode==="admin"||mode==="adminCsv"){
   if(!a)return fail(401,"Author sign-in required.");
   const [partners,profiles,events,orders,logs]=await Promise.all(["bookseller-partners/","network-directory/","bookseller-requests/","wholesale-orders/","network-audit/"].map(x=>list(h,x)));
   if(mode==="adminCsv")return csv("pmf-partners",[["Organization","Business types","Status","Outreach","Follow-up","Requested methods"],...partners.map(x=>[x.organization,(x.businessTypes||[]).join("; "),x.status,x.outreach,x.followUp,(x.methods||[]).join("; ")])]);
   return ok({policy:await get(h,"network-settings/pricing")||{status:"Draft",values:network.DEFAULT_PRICING},policies:await get(h,"network-settings/legal")||{status:"Draft",version:"",text:""},profiles:profiles.map(r=>({...r,organization:partners.find(p=>p.id===r.partnerId)?.organization||"Former partner"})),audit:logs.sort((x,y)=>y.createdAt.localeCompare(x.createdAt)).slice(0,100),metrics:{registered:partners.length,active:partners.filter(x=>x.status==="Active").length,online:partners.filter(x=>x.businessTypes?.includes("Online-only")).length,physical:partners.filter(x=>x.businessTypes?.includes("Brick-and-mortar")).length,hybrid:partners.filter(x=>x.businessTypes?.includes("Hybrid")).length,events:events.filter(x=>x.type==="Event"&&!["Resolved","Declined"].includes(x.status)).length,requests:orders.length,fulfillmentInterest:events.filter(x=>["Custom fulfillment","Inventory-free interest"].includes(x.type)&&!["Resolved","Declined"].includes(x.status)).length}});
  }
  if(!p)return fail(401,"Partner sign-in required.");
  return ok({profile:await get(h,"network-directory/"+p.id)||null,cart:await get(h,"network-carts/"+p.id)||null});
 }
 let b;try{b=JSON.parse(e.body||"{}");if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return fail(400,"Invalid request.");}
 if(b.action==="profile"){
  if(!p)return fail(401,"Partner sign-in required.");const profile=network.directoryProfile(b.profile||{});
  await h.setJSON("network-directory/"+p.id,{partnerId:p.id,profile,approved:false,featured:false,updatedAt:now()});return ok({ok:true});
 }
 if(b.action==="saveCart"){
  if(!p)return fail(401,"Partner sign-in required.");if(!Array.isArray(b.items)||b.items.length>100)return fail(400,"Invalid cart.");
  const products=await catalog.list(h,{tradeOnly:true,production:catalog.isProductionDeploy(e)}),ids=new Set(products.filter(trade.eligible).map(x=>x.id)),seen=new Set();let quantity=0;
  for(const i of b.items){if(!i||!ids.has(i.id)||seen.has(i.id)||!Number.isSafeInteger(i.quantity)||i.quantity<1||i.quantity>10000)return fail(400,"Invalid cart item.");seen.add(i.id);quantity+=i.quantity;}if(quantity>10000)return fail(400,"Order limit exceeded.");
  await h.setJSON("network-carts/"+p.id,{items:b.items.map(x=>({id:x.id,quantity:x.quantity})),updatedAt:now()});return ok({ok:true});
 }
 if(!a)return fail(401,"Author sign-in required.");
 if(b.action==="directoryReview"){
  const k="network-directory/"+b.id,r=validId(b.id)?await h.getWithMetadata(k,{type:"json",consistency:"strong"}):null;
  if(!r||!r.data.profile.consent)return fail(409,"Current partner consent is required.");
  if(!(await h.setJSON(k,{...r.data,approved:b.approved===true,featured:b.approved===true&&b.featured===true,updatedAt:now()},{onlyIfMatch:r.etag})).modified)return fail(409,"Profile changed. Review again.");
  await audit(h,"Directory review",b.id);return ok({ok:true});
 }
 if(b.action==="pricingDraft"){const values=network.pricing(b.values);await h.setJSON("network-settings/pricing",{status:"Draft",values,updatedAt:now()});await audit(h,"Pricing draft saved");return ok({ok:true});}
 if(b.action==="profit"){const policy=network.pricing(b.policy||{});return ok({result:network.profit(b.input||{},policy)});}
 if(b.action==="legalDraft"){const version=network.text(b.version,80),text=network.text(b.text,15000);if(!version||!text)return fail(400,"Enter a version and draft text.");await h.setJSON("network-settings/legal",{status:"Draft",version,text,updatedAt:now()});await audit(h,"Legal draft saved",version);return ok({ok:true});}
 return fail(400,"Unknown action.");
 }catch(err){if(/^(Enter |Invalid )/.test(err?.message||""))return fail(400,err.message);console.error("Network operation failed",err?.name);return fail(503,"Network temporarily unavailable.");}
}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};