import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import ops from "../lib/pmf-trade-ops.js";
import ledger from "../lib/pmf-trade-ledger.js";
import inventory from "../lib/pmf-inventory.js";
import trade from "../../trade-pricing.js";
const {get,validId}=auth,ok=x=>admin.json(200,x),fail=(s,error)=>admin.json(s,{error});
async function all(h,prefix){let cursor,rows=[],pages=0;do{const r=await h.list({prefix,...(cursor?{cursor}:{})});for(const b of r.blobs||[]){const x=await get(h,b.key);if(x)rows.push(x);}cursor=r.cursor;if(++pages>100&&cursor)throw Error("Limit");}while(cursor);return rows;}
const squareConfigured=()=>String(process.env.SQUARE_ENVIRONMENT||"").toLowerCase()==="production"&&Boolean(process.env.SQUARE_ACCESS_TOKEN&&process.env.SQUARE_LOCATION_ID&&process.env.PMF_SQUARE_WEBHOOK_SIGNATURE_KEY&&process.env.PMF_SQUARE_WEBHOOK_NOTIFICATION_URL);
const squareReady=()=>squareConfigured()&&process.env.PMF_TRADE_SQUARE_ENABLED==="true";
async function square(path,body){const r=await fetch("https://connect.squareup.com/v2/"+path,{method:body?"POST":"GET",headers:{"Authorization":"Bearer "+process.env.SQUARE_ACCESS_TOKEN,"Square-Version":"2026-09-16","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new inventory.InventoryError("Square request unavailable. No new attempt with a different key is permitted.",502);return d;}
async function handler(e){
 if(!["GET","POST"].includes(e.httpMethod))return fail(405,"Method not allowed.");
 if(e.httpMethod==="POST"&&!admin.sameOrigin(e))return fail(403,"Invalid origin.");
 if((e.body||"").length>24000)return fail(413,"Request too large.");
 try{
 const h=await catalog.store(e),a=e.queryStringParameters?.mode==="admin"&&admin.authorized(e),p=await auth.session(e,h),prod=catalog.isProductionDeploy(e);
 if(!a&&!p)return fail(401,"Sign in required.");
 const dbReady=prod&&await ledger.ready();
 if(e.httpMethod==="GET"){
  if(!a)return ok({orders:dbReady?(await ledger.list(p.id)).map(r=>ops.view(r,false)):[],admin:false});
  const products=(await catalog.list(h,{tradeOnly:true,production:prod})).filter(trade.eligible),costs={};for(const x of products)costs[x.id]=await get(h,"trade-costs/"+x.id);
  const requests=(await all(h,"wholesale-orders/")).filter(x=>!x.archivedAt&&["Order received","Under review"].includes(x.status)).map(x=>({id:x.id,organization:x.organization,quantity:x.quantity,discount:x.discount,lines:x.lines,partnerId:x.partnerId||null}));
  return ok({admin:true,dbReady,squareReady:dbReady&&squareReady(),squareConfigured:dbReady&&squareConfigured(),products:products.map(x=>({id:x.id,title:x.title,format:x.format,msrp:x.wholesaleMsrpCents})),costs,requests,orders:dbReady?(await ledger.list()).map(r=>ops.view(r,true)):[]});
 }
 if(!a)return fail(403,"Author access required.");let b;try{b=JSON.parse(e.body||"{}");if(!b||typeof b!=="object"||Array.isArray(b))throw Error();}catch{return fail(400,"Invalid request.");}
 if(b.action==="cost"){if(!validId(b.id))return fail(400,"Invalid title.");const products=await catalog.list(h,{tradeOnly:true,production:prod});if(!products.some(x=>x.id===b.id&&trade.eligible(x)))return fail(400,"Invalid trade title.");await h.setJSON("trade-costs/"+b.id,{...ops.costProfile(b),updatedAt:new Date().toISOString()});return ok({ok:true});}
 if(!validId(b.id))return fail(400,"Invalid order.");
 if(b.action==="quote"||b.action==="reserve"){
  const order=await get(h,"wholesale-orders/"+b.id),meta=await get(h,"bookseller-order-meta/"+b.id),invoice=await get(h,"trade-invoices/"+b.id);if(invoice?.status==="Issued"&&invoice.source==="legacy")return fail(409,"An issued Square invoice copy exists. Do not open a second payment workflow.");
  if(!order||order.archivedAt||!["Order received","Under review"].includes(order.status)||meta?.invoiceUrl)return fail(409,"Only open, uninvoiced wholesale requests can use this workflow.");
  const products=await catalog.list(h,{tradeOnly:true,production:prod}),costs={};for(const l of order.lines||[])costs[l.id]=await get(h,"trade-costs/"+l.id);
  const quote=ops.quote(order,products,costs,b);
  if(b.action==="quote")return ok({quote});
  if(!dbReady)return fail(503,"Production inventory ledger is unavailable. No stock changed.");
  if(b.confirm!==true||b.expectedTotalCents!==quote.totalCents)return fail(409,"Review the current quote and confirm the exact total first.");
  if(quote.changed&&b.agreedRevisedPrice!==true)return fail(409,"Confirm the bookseller accepted revised pricing before reserving.");
  if(await ledger.get(order.id))return fail(409,"This order already has a financial record.");
  if(order.partnerId){const partner=await get(h,"bookseller-partners/"+order.partnerId);if(partner?.status!=="Active"||!(partner.approvedMethods??["Direct wholesale"]).includes("Direct wholesale"))return fail(409,"Partner is not active.");}
  return ok({order:ops.view(await ledger.reserve(order,quote),true)});
 }
 if(!dbReady)return fail(503,"Production inventory ledger unavailable.");
 if(b.action==="release")return ok({released:await ledger.release(b.id)});
 if(b.action==="link"){
  if(!squareReady()||b.confirm!==true)return fail(503,"Square readiness and explicit author confirmation are required.");
  const original=await get(h,"wholesale-orders/"+b.id),meta=await get(h,"bookseller-order-meta/"+b.id);if(!original||original.archivedAt||!["Order received","Under review"].includes(original.status)||meta?.invoiceUrl)return fail(409,"Existing manual invoice or status conflict; reconcile before creating a checkout link.");
  const r=await ledger.startLink(b.id);if(r.status==="awaiting_payment")return ok({order:ops.view(r,true)});
  const d=await square("online-checkout/payment-links",{idempotency_key:"trade-"+r.order_id,quick_pay:{name:"P.M. France wholesale "+r.order_id.slice(0,8),price_money:{amount:r.expected_total_cents,currency:"USD"},location_id:process.env.SQUARE_LOCATION_ID},payment_note:"P.M. France wholesale "+r.order_id});
  const l=d.payment_link,u=ops.squareUrl(l?.url);if(!u||!l?.id||!l?.order_id)return fail(502,"Square response needs reconciliation. Stock remains reserved.");
  return ok({order:ops.view(await ledger.attach(b.id,{...l,url:u}),true)});
 }
 if(b.action==="verify"){
  if(!squareConfigured()||typeof b.paymentId!=="string"||!b.paymentId.trim()||b.paymentId.length>150)return fail(400,"Enter the Square payment ID.");
  const r=await ledger.get(b.id);if(!r?.square_order_id)return fail(409,"No Square checkout attached.");
  const d=await square("payments/"+encodeURIComponent(b.paymentId.trim()));if(!ops.validPayment(r,d.payment,process.env.SQUARE_LOCATION_ID))return fail(409,"Payment does not exactly match this order, amount, currency and merchant location.");
  return ok({result:await ledger.confirm(d.payment)});
 }
 if(b.action==="ship"||b.action==="deliver")return ok({order:ops.view(await ledger.ship(b.id,b.action==="ship"?"shipped":"delivered",b.tracking),true)});
 return fail(400,"Unknown action.");
 }catch(err){if(err instanceof inventory.InventoryError)return fail(err.status,err.message);if(err?.code==="23505")return fail(409,"Order or payment already recorded.");if(/^(Enter |Invalid )/.test(err?.message||""))return fail(400,err.message);console.error("Trade operations",err?.name);return fail(503,"Trade operations unavailable.");}
}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};
