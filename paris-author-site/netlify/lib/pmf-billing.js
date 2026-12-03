"use strict";
const ops=require("./pmf-trade-ops");
const clean=(v,n)=>typeof v==="string"?v.trim().slice(0,n):"";
function cents(v){if(v==null||v==="")throw Error("Enter explicit shipping and tax amounts, including zero when applicable.");const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>100000000)throw Error("Enter valid nonnegative whole cents.");return n;}
function date(v){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error("Enter a valid due date.");const d=new Date(v+"T00:00:00Z");if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)throw Error("Enter a valid due date.");return v;}
function draft(o,r,b,now=new Date().toISOString()){
 if(!o||o.archivedAt||o.status==="Cancelled")throw Error("Invalid or cancelled order.");
 if(r&&["released","review"].includes(r.status))throw Error("Resolve the managed order before preparing its invoice.");
 const source=r?"managed":"legacy",q=r?.quote,lines=(q?.lines||o.lines||[]).map(l=>{if(!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>10000||!Number.isSafeInteger(l.unitCents)||l.unitCents<1)throw Error("Enter final prices in the original order workflow before invoicing.");const lineCents=l.quantity*l.unitCents;if(!Number.isSafeInteger(lineCents)||lineCents>100000000)throw Error("Invalid invoice line amount.");return {title:clean(l.title,250),format:clean(l.format,100),quantity:l.quantity,unitCents:l.unitCents,lineCents,discount:Number.isInteger(l.discount)?l.discount:o.discount};});
 if(!lines.length||lines.length>100)throw Error("Invalid invoice lines.");
 const subtotalCents=lines.reduce((s,l)=>s+l.lineCents,0),shippingCents=cents(q?q.shippingChargeCents:b.shippingCents),taxCents=cents(q?q.taxCents:b.taxCents),totalCents=subtotalCents+shippingCents+taxCents;
 if(totalCents<1||totalCents>100000000||q&&q.totalCents!==totalCents)throw Error("Invalid or inconsistent invoice total.");
 return {orderId:o.id,number:"PMF-"+String(o.createdAt||now).slice(0,4)+"-"+o.id.toUpperCase(),source,customer:{organization:clean(o.organization,150),contact:clean(o.contact,150),email:clean(o.email,254),shippingAddress:clean(o.address,500)},purchaseOrder:clean(o.purchaseOrder,100),lines,subtotalCents,shippingCents,taxCents,totalCents,currency:"USD",dueDate:date(b.dueDate),notes:clean(b.notes,1000),status:"Draft",updatedAt:now};
}
function paymentSource(o,r,meta){if(r)return {source:"managed",url:r.status==="awaiting_payment"?ops.squareUrl(r.square_url):null,ref:r.square_order_id||"",status:r.status,verifiedPaid:["paid","shipped","delivered"].includes(r.status)&&Boolean(r.payment_id)};return {source:"legacy",url:o.status==="Cancelled"?null:ops.squareUrl(meta?.invoiceUrl),ref:"",status:o.status,verifiedPaid:false};}
function issue(d,o,r,meta,b,now=new Date().toISOString()){
 if(!d||d.status!=="Draft")throw Error("Invalid draft. An issued copy cannot be overwritten.");
 if(!o||o.archivedAt||o.status==="Cancelled")throw Error("Invalid or cancelled order.");
 const p=paymentSource(o,r,meta);if(d.source!==p.source)throw Error("Invalid payment workflow. Rebuild the draft.");
 if(b.confirm!==true||cents(b.squareTotalCents)!==d.totalCents)throw Error("Enter the exact Square total and confirm the same payment record.");
 if(r){if(!["awaiting_payment","paid","shipped","delivered"].includes(r.status)||!p.ref||(!p.url&&!p.verifiedPaid)||r.quote.totalCents!==d.totalCents)throw Error("Invalid managed payment record. Create or verify the original Square checkout first.");}
 else if(!p.url)throw Error("Enter the existing Square invoice link in the Trade Command Center first.");
 const reference=r?p.ref:clean(b.squareReference,150);if(!reference)throw Error("Enter the reference or invoice number from Square.");
 return {...d,status:"Issued",issuedAt:now,updatedAt:now,paymentReference:reference,issuedUrl:r?null:p.url};
}
function view(d,o,r,meta){const p=paymentSource(o,r,meta),matches=d?.source===p.source&&(p.source==="managed"?d?.paymentReference===p.ref:d?.issuedUrl===p.url);const payable=d?.status==="Issued"&&matches&&(p.source==="managed"?p.status==="awaiting_payment":!["Payment received","Printing / Processing","Shipped","Delivered","Cancelled"].includes(p.status));const {issuedUrl,...safe}=d||{};return d?{...safe,paymentUrl:payable?p.url:null,paymentStatus:p.status,verifiedPaid:p.verifiedPaid&&matches,paymentConflict:d.status==="Issued"&&!matches&&!(p.source==="legacy"&&o.status==="Cancelled")}:null;}
module.exports={draft,issue,view,paymentSource};
