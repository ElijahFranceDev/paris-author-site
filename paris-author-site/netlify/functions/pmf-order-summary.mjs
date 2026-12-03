import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import admin from "../lib/pmf-admin-auth.js";
import auth from "../lib/pmf-bookseller-auth.js";
import catalog from "../lib/pmf-store.js";
import summary from "../lib/pmf-order-summary.js";
const fail=(s,error)=>admin.json(s,{error});
async function handler(e){if(e.httpMethod!=="GET")return fail(405,"Method not allowed.");try{
 const a=e.queryStringParameters?.mode==="admin"&&admin.authorized(e);
 const h=await catalog.store(e),p=a?null:await auth.session(e,h);
 if(!a&&!p)return fail(401,"Sign in required.");
 const id=e.queryStringParameters?.id;if(!auth.validId(id))return fail(400,"Invalid order reference.");
 const o=await auth.get(h,"wholesale-orders/"+id);if(!o||(!a&&!auth.owns(p,o)))return fail(404,"Order not found.");
 return admin.json(200,{order:summary.summary(o)});
 }catch(err){console.error("Order summary",err?.name);return fail(503,"Order summary unavailable.");}}
export default async(request,context)=>fromLegacyResponse(await handler(await toLegacyEvent(request,context)));
export const config={rateLimit:{action:"rate_limit",windowSize:60,windowLimit:30,aggregateBy:["ip","domain"]}};