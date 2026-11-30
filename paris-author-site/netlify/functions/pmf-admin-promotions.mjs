import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import auth from "../lib/pmf-admin-auth.js";
import catalog from "../lib/pmf-store.js";
import promos from "../lib/pmf-promotions.js";
import pricing from "../lib/pmf-square-cart.js";
async function run(event){
 const denied=event.httpMethod==="GET"?(!auth.authorized(event)?auth.json(401,{error:"Sign in first."}):null):auth.reject(event);
 if(denied)return denied;
 if(!["GET","POST"].includes(event.httpMethod))return auth.json(405,{error:"Method not allowed."});
 try{
  const handle=await catalog.store(event), records=await promos.load(handle);
  const products=await catalog.list(handle,{production:catalog.isProductionDeploy(event)});
  if(event.httpMethod==="GET")return auth.json(200,{promotions:records,products:products.filter(p=>p.category==="book").map(catalog.display)});
  if((event.body||"").length>20000)return auth.json(413,{error:"Request too large."});
  const body=JSON.parse(event.body||"{}");
  if(body.action!=="save")return auth.json(400,{error:"Invalid action."});
  const raw=body.promotion||{}, previous=records.find(p=>p.id===raw.id);
  if(raw.id&&!previous)return auth.json(404,{error:"Promotion not found."});
  if(!previous&&records.length>=100)return auth.json(400,{error:"Promotion limit reached."});
  const p=promos.normalize(raw,products,previous);
  if(p.kind==="code"&&records.some(x=>x.id!==p.id&&x.kind==="code"&&x.code===p.code))return auth.json(409,{error:"That code already exists."});
  await handle.setJSON(promos.KEY,[...records.filter(x=>x.id!==p.id),p]);
  return auth.json(200,{promotion:p});
 }catch(e){if(e instanceof pricing.CartError||e instanceof SyntaxError)return auth.json(400,{error:e.message});console.error("Promotions admin",e);return auth.json(503,{error:"Promotions are temporarily unavailable."});}
}
export default async function handler(request,context){return fromLegacyResponse(await run(await toLegacyEvent(request,context)));}
