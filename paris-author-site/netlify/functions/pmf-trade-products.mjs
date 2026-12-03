import {toLegacyEvent,fromLegacyResponse} from "../lib/pmf-v2-bridge.mjs";
import catalog from "../lib/pmf-store.js";
import auth from "../lib/pmf-admin-auth.js";
import inventory from "../lib/pmf-inventory.js";
export default async function handler(request,context){
 const event=await toLegacyEvent(request,context);
 if(event.httpMethod!=="GET")return fromLegacyResponse(auth.json(405,{error:"Method not allowed"}));
 try{
  const classic=event.queryStringParameters?.channel==="classic";
  const products=(await inventory.availability(await catalog.list(await catalog.store(event),{production:catalog.isProductionDeploy(event),...(classic?{classicTradeOnly:true}:{tradeOnly:true})}))).map(catalog.display).map(p=>({id:p.id,title:p.title,description:p.description,category:p.category,format:p.format,author:p.author,sku:p.sku,shipping:p.shipping,wholesaleMsrpCents:p.wholesaleMsrpCents,wholesaleResaleCents:p.wholesaleResaleCents,preorder:p.preorder,comingSoon:p.comingSoon,stock:p.stock,imageUrl:p.imageUrl,tradeExclusive:!p.published,metadata:p.tradeMetadata}));
  return fromLegacyResponse(auth.json(200,{products}));
 }catch(err){console.error("Trade catalog",err?.name);return fromLegacyResponse(auth.json(503,{error:"The wholesale catalog is temporarily unavailable."}));}
}
