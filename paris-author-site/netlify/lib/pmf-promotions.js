"use strict";
const {randomUUID}=require("node:crypto");
const {CartError}=require("./pmf-square-cart");
const KEY="promotions/v1";
const codeOf=x=>String(x||"").trim().toUpperCase();
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
async function load(handle){const v=await handle.get(KEY,{type:"json",consistency:"strong"});return Array.isArray(v)?v:[];}
function normalize(raw,products,previous){
 const kind=raw.kind;
 const name=String(raw.name||"").trim();
 const code=codeOf(raw.code);
 const type=raw.type;
 if(!["code","bundle","quantity"].includes(kind)||name.length<2||name.length>80)throw new CartError("Enter a promotion name and valid kind.");
 if(kind==="code"&&!/^[A-Z0-9_-]{3,32}$/.test(code))throw new CartError("Use 3–32 letters, numbers, dashes or underscores for the code.");
 if(!["percent","fixed","shipping","bundlePrice"].includes(type)||type==="bundlePrice"&&kind!=="bundle"||type==="shipping"&&kind!=="code")throw new CartError("Invalid discount type.");
 const amount=type==="shipping"?0:raw.amount;
 if(type==="percent"?!int(amount,1,99):type!=="shipping"&&!int(amount,1,999999))throw new CartError("Enter a valid discount amount.");
 const ids=Array.isArray(raw.productIds)?[...new Set(raw.productIds)]:[];
 if(ids.length>20||ids.some(id=>!products.some(p=>p.id===id&&p.category==="book"&&!p.deletedAt)))throw new CartError("Select valid catalog books.");
 if(kind==="bundle"&&ids.length<2)throw new CartError("Select at least two books for a bundle.");
 const minUnits=kind==="quantity"?raw.minUnits:0;
 if(kind==="quantity"&&!int(minUnits,2,40))throw new CartError("Enter 2–40 books for the quantity deal.");
 const minSubtotal=raw.minSubtotal??0;
 if(!int(minSubtotal,0,1000000))throw new CartError("Invalid minimum subtotal.");
 const date=v=>{if(!v)return null;const t=Date.parse(v);if(!Number.isFinite(t))throw new CartError("Invalid schedule.");return new Date(t).toISOString();};
 const startsAt=date(raw.startsAt),endsAt=date(raw.endsAt);
 if(startsAt&&endsAt&&startsAt>=endsAt)throw new CartError("End date must be after start date.");
 return {id:previous?.id||randomUUID(),kind,name,code:kind==="code"?code:"",type,amount,productIds:ids,minUnits,minSubtotal,startsAt,endsAt,active:raw.active===true};
}
function active(p,now=Date.now()){return p.active===true&&(!p.startsAt||Date.parse(p.startsAt)<=now)&&(!p.endsAt||Date.parse(p.endsAt)>now);}
function apply(order,products,promotions,rawCode,now=Date.now()){
 const code=codeOf(rawCode);
 const current=promotions.filter(p=>active(p,now));
 const byId=new Map(products.map(p=>[p.id,p]));
 function benefit(p){
  if(order.items.some(i=>i.preorder)||order.subtotalCents<p.minSubtotal)return null;
  const eligible=order.items.filter(i=>byId.get(i.id)?.category==="book"&&(!p.productIds.length||p.productIds.includes(i.id)));
  const units=eligible.reduce((s,i)=>s+i.qty,0);
  if(!units||p.kind==="quantity"&&units<p.minUnits)return null;
  if(p.kind==="bundle"&&!p.productIds.every(id=>eligible.some(i=>i.id===id)))return null;
  const basis=p.kind==="bundle"?eligible.reduce((s,i)=>s+i.cents,0):eligible.reduce((s,i)=>s+i.cents*i.qty,0);
  let discount=0,shippingDiscount=0;
  if(p.type==="shipping")shippingDiscount=order.shippingCents;
  else if(p.type==="percent")discount=Math.floor(basis*p.amount/100);
  else if(p.type==="bundlePrice")discount=Math.max(0,basis-p.amount);
  else discount=p.amount;
  discount=Math.min(discount,basis,Math.max(0,order.subtotalCents-1));
  if(!discount&&!shippingDiscount)return null;
  return {name:p.name,code:p.code,discount,shippingDiscount,savings:discount+shippingDiscount};
 }
 let selected=null;
 if(code){const p=current.find(p=>p.kind==="code"&&p.code===code);selected=p&&benefit(p);if(!selected)throw new CartError("This promo code is invalid, expired or not eligible for this cart.");}
 for(const p of current.filter(p=>p.kind!=="code")){const deal=benefit(p);if(deal&&(!selected||deal.savings>selected.savings))selected=deal;}
 if(!selected)return {...order,discountCents:0,shippingDiscountCents:0,promotionName:null};
 return {...order,discountCents:selected.discount,shippingDiscountCents:selected.shippingDiscount,shippingCents:order.shippingCents-selected.shippingDiscount,totalCents:order.totalCents-selected.savings,promotionName:selected.name,promotionCode:selected.code||null};
}
module.exports={KEY,load,normalize,active,apply};
