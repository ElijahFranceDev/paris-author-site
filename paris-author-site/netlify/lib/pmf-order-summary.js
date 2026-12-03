"use strict";
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
function summary(o){if(!o||!Array.isArray(o.lines)||!o.lines.length)throw Error("Invalid order.");
 const lines=o.lines.map(l=>{if(!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10000)throw Error("Invalid quantity.");const unitCents=Number.isSafeInteger(l.unitCents)&&l.unitCents>=0?l.unitCents:null;return {title:clean(l.title,250),format:clean(l.format,100),quantity:l.quantity,unitCents,lineCents:unitCents===null?null:unitCents*l.quantity};});
 const knownSubtotalCents=lines.reduce((s,l)=>s+(l.lineCents??0),0),pendingQuantity=lines.reduce((s,l)=>s+(l.unitCents===null?l.quantity:0),0);
 return {id:o.id,createdAt:o.createdAt,status:o.status,customer:{organization:clean(o.organization,150),contact:clean(o.contact,150),address:clean(o.address,500)},purchaseOrder:clean(o.purchaseOrder,100),quantity:lines.reduce((s,l)=>s+l.quantity,0),discount:Number.isInteger(o.discount)?o.discount:null,lines,knownSubtotalCents,pendingQuantity,subtotalCents:pendingQuantity?null:knownSubtotalCents};
}
module.exports={summary};