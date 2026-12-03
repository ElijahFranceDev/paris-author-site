"use strict";
const trade=require("../../trade-pricing");
const cents=(v,max=100000000)=>{if(v===null||v===undefined||v==="")throw Error("Enter all required cost, shipping and tax amounts, including explicit zero where appropriate.");const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>max)throw Error("Enter valid nonnegative whole cents.");return n;};
const cap=v=>v==null||v===""?null:cents(v,65);
function costProfile(b){return {unitCostCents:cents(b.unitCostCents,1000000),maxDiscount:cap(b.maxDiscount),verified:b.verified===true,note:typeof b.note==="string"?b.note.trim().slice(0,300):""};}
function quote(order,products,costs,input){
 if(!order?.lines?.length||order.lines.length>100)throw Error("Invalid wholesale request.");
 const q=order.lines.reduce((s,l)=>s+l.quantity,0);if(!Number.isSafeInteger(q)||q<1||q>10000)throw Error("Invalid total quantity.");
 const byId=new Map(products.filter(trade.eligible).map(p=>[p.id,p])),seen=new Set(),requested=trade.discount(q),partnerCap=cap(input.partnerCap);
 const shippingCostCents=cents(input.shippingCostCents),shippingChargeCents=cents(input.shippingChargeCents),taxCents=cents(input.taxCents);
 const lines=order.lines.map(l=>{const p=byId.get(l.id),c=costs[l.id];if(!p||seen.has(l.id)||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10000)throw Error("Invalid or no longer orderable title.");seen.add(l.id);if(!c?.verified)throw Error("Enter and verify a cost for "+p.title+".");const unitCostCents=cents(c.unitCostCents,1000000),discount=Math.min(requested,c.maxDiscount??65,partnerCap??65),unitCents=trade.unit(p.wholesaleMsrpCents,discount);if(!unitCents)throw Error("Enter an official MSRP for "+p.title+".");return {id:p.id,title:p.title,format:p.format,quantity:l.quantity,msrpCents:p.wholesaleMsrpCents,discount,unitCents,unitCostCents,trackStock:p.trackStock===true};});
 const subtotalCents=lines.reduce((s,l)=>s+l.unitCents*l.quantity,0),costCents=lines.reduce((s,l)=>s+l.unitCostCents*l.quantity,0)+shippingCostCents,revenueCents=subtotalCents+shippingChargeCents,totalCents=revenueCents+taxCents,feesCents=Math.ceil(totalCents*3/100)+30,profitCents=revenueCents-costCents-feesCents,marginBps=Math.floor(profitCents*10000/revenueCents),review=marginBps<1000||lines.some(l=>l.unitCents<l.unitCostCents);
 if(totalCents>100000000||totalCents<=0)throw Error("Invalid final payment total.");
 return {lines,quantity:q,requestedDiscount:requested,partnerCap,subtotalCents,shippingCostCents,shippingChargeCents,taxCents,totalCents,revenueCents,costCents,feesCents,profitCents,marginBps,review,changed:lines.some(l=>l.discount!==requested||l.msrpCents!==order.lines.find(x=>x.id===l.id)?.wholesaleMsrpCents)};
}
function publicQuote(q){return {lines:q.lines.map(({unitCostCents,trackStock,...l})=>l),quantity:q.quantity,subtotalCents:q.subtotalCents,shippingChargeCents:q.shippingChargeCents,taxCents:q.taxCents,totalCents:q.totalCents};}
function view(r,admin){return {id:r.order_id,partnerId:r.partner_id,status:r.status,quote:admin?r.quote:publicQuote(r.quote),url:r.status==="awaiting_payment"?r.square_url:null,tracking:r.tracking,paidAt:r.paid_at,linkStarted:Boolean(r.link_started_at),createdAt:r.created_at};}
function validPayment(r,p,location){return p?.status==="COMPLETED"&&p.order_id===r.square_order_id&&p.location_id===location&&p.amount_money?.currency==="USD"&&Number(p.amount_money.amount)===Number(r.expected_total_cents)&&typeof p.id==="string"&&!!p.id;}
function squareUrl(v){try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&(u.hostname==="square.link"||u.hostname.endsWith(".square.link")||u.hostname==="square.site"||u.hostname.endsWith(".square.site")||u.hostname==="squareup.com"||u.hostname.endsWith(".squareup.com"))?u.href:null;}catch{return null;}}
module.exports={costProfile,quote,publicQuote,view,validPayment,squareUrl};
