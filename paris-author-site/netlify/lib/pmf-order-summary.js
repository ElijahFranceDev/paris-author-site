"use strict";
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
function summary(o){if(!o||!Array.isArray(o.lines)||!o.lines.length)throw Error("Invalid order.");
 const lines=o.lines.map(l=>{if(!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10000)throw Error("Invalid quantity.");const unitCents=Number.isSafeInteger(l.unitCents)&&l.unitCents>=0?l.unitCents:null;return {title:clean(l.title,250),format:clean(l.format,100),quantity:l.quantity,unitCents,lineCents:unitCents===null?null:unitCents*l.quantity};});
 const knownSubtotalCents=lines.reduce((s,l)=>s+(l.lineCents??0),0),pendingQuantity=lines.reduce((s,l)=>s+(l.unitCents===null?l.quantity:0),0);
 return {id:o.id,createdAt:o.createdAt,status:o.status,customer:{organization:clean(o.organization,150),contact:clean(o.contact,150),address:clean(o.address,500)},purchaseOrder:clean(o.purchaseOrder,100),quantity:lines.reduce((s,l)=>s+l.quantity,0),discount:Number.isInteger(o.discount)?o.discount:null,lines,knownSubtotalCents,pendingQuantity,subtotalCents:pendingQuantity?null:knownSubtotalCents};
}
function validAmount(v){return Number.isSafeInteger(v)&&v>=0&&v<=100000000;}
function charges(raw){if(!validAmount(raw?.shippingCents)||!validAmount(raw?.taxCents))throw Error("Enter valid shipping and tax amounts, including explicit zero when appropriate.");return {shippingCents:raw.shippingCents,taxCents:raw.taxCents};}
function withCharges(o,record,managed=null,issued=null){
 const q=managed?.quote,source=q?"reviewed":issued?.status==="Issued"&&issued.source==="legacy"?"issued":"original";
 const s=summary(q?{...o,lines:q.lines}:o);
 if(q){s.discount=null;s.lines=s.lines.map((l,i)=>({...l,discount:Number.isInteger(q.lines[i].discount)?q.lines[i].discount:null}));}
 const candidate=q?{shippingCents:q.shippingChargeCents,taxCents:q.taxCents}:source==="issued"?{shippingCents:issued.shippingCents,taxCents:issued.taxCents}:record;
 const known=validAmount(candidate?.shippingCents)&&validAmount(candidate?.taxCents);
 const total=known&&s.subtotalCents!==null?s.subtotalCents+candidate.shippingCents+candidate.taxCents:null;
 if(q&&total!==q.totalCents||source==="issued"&&total!==issued.totalCents)throw Error("Order totals require reconciliation.");
 return {...s,source,shippingCents:known?candidate.shippingCents:null,taxCents:known?candidate.taxCents:null,totalCents:total,chargesUpdatedAt:source==="original"&&known?record.updatedAt:null,editable:source==="original"&&!o.archivedAt&&o.status!=="Cancelled"};
}
module.exports={summary,charges,withCharges};