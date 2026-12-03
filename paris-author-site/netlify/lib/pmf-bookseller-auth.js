"use strict";
const crypto=require("node:crypto");
const COOKIE="pmf_bookseller",TTL=60*60*12;
const validId=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const digest=v=>crypto.createHash("sha256").update(v).digest("hex");
const equal=(a,b)=>typeof a==="string"&&typeof b==="string"&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const ready=()=>Boolean(process.env.PMF_ADMIN_SESSION_SECRET?.length>=32);
const sign=v=>crypto.createHmac("sha256",process.env.PMF_ADMIN_SESSION_SECRET).update("bookseller-v1:"+v).digest("hex");
const issueKey=()=>crypto.randomBytes(32).toString("hex");
const cookie=(p)=>{const body=[p.id,p.keyHash,Math.floor(Date.now()/1000)+TTL].join(".");return COOKIE+"="+body.split(".").filter((_,i)=>i!==1).join(".")+"."+sign(body)+"; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age="+TTL;};
const clearCookie=()=>COOKIE+"=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0";
const get=(h,k)=>h.get(k,{type:"json",consistency:"strong"});
async function session(event,h){
 if(!ready())return null;
 const token=String(event.headers?.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="))?.slice(COOKIE.length+1);
 const [id,exp,sig,...extra]=(token||"").split(".");
 if(extra.length||!validId(id)||!/^\d{10}$/.test(exp||"")||!/^\w{64}$/.test(sig||"")||Number(exp)<=Date.now()/1000||Number(exp)>Date.now()/1000+TTL+1)return null;
 const p=await get(h,"bookseller-partners/"+id);
 if(!p||p.status!=="Active"||!p.keyHash||!equal(sign([id,p.keyHash,exp].join(".")),sig))return null;
 return p;
}
function verifyKey(p,key){return Boolean(p?.status==="Active"&&/^[a-f0-9]{64}$/.test(key||"")&&equal(p.keyHash,digest(key)));}
function publicPartner(p){return {id:p.id,organization:p.organization,contact:p.contact,email:p.email,address:p.address,kind:p.kind,status:p.status,businessTypes:p.businessTypes||[],methods:p.methods||["Direct wholesale"],approvedMethods:p.approvedMethods||["Direct wholesale","Ingram distribution"]};}
const owns=(p,o)=>Boolean(p&&o&&o.partnerId===p.id);
module.exports={validId,digest,ready,issueKey,cookie,clearCookie,session,verifyKey,publicPartner,owns,get};
