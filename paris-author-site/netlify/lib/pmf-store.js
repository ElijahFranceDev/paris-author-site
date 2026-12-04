"use strict";
const crypto = require("node:crypto");
const {visible}=require("./pmf-bookstore-release");
const tradeVisibility=require("./pmf-trade-visibility");
const network=require("./pmf-network");
const {seedProductionCatalog}=require("./pmf-seed");
const {seedAdditionalCatalog}=require("./pmf-expand-catalog");
const {setReadyForSale}=require("./pmf-release-status");
const {correctPreorderFlags}=require("./pmf-preorder-safety");
const {publishUpdatedSmileTerms}=require("./pmf-smile-release");
const {appendMysteryBoxTerms}=require("./pmf-box-fulfillment");
const {updateMysteryBoxShipping}=require("./pmf-shipping-window");
const CATEGORIES=["book","merchandise","collectible","bundle","other"];
const FORMATS=["Paperback","Hardcover","Ebook","Signed edition","Special edition","Physical product","Digital product","Other"];
const SHIPPING=["free-us","square-calculated","digital"];
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const uuid=()=>crypto.randomUUID();
const validId=s=>typeof s==="string" && UUID.test(s);
const str=(value,max)=>typeof value==="string"?value.trim().slice(0,max):"";
const squareUrl=s=>{
  if(!s) return "";
  try{
    const url=new URL(s);
    const h=url.hostname.toLowerCase();
    if(url.protocol!=="https:" || url.username || url.password ||
       !(h==="square.link"||h.endsWith(".square.link")||h==="square.site"||h.endsWith(".square.site")||h==="squareup.com"||h.endsWith(".squareup.com"))) return null;
    return url.toString();
  }catch{return null;}
};
function optionalTradePrice(value){
 if(value===null||value===undefined||value==="")return null;
 if(!Number.isSafeInteger(value)||value<1||value>1000000)throw Error("Enter a valid trade price.");
 return value;
}
function normalize(input,prior){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid product");
 const title=str(input.title,150),description=str(input.description,4000);
 const cents=Number(input.priceCents);
 if(title.length<2||title.length>150)throw Error("Enter a product title (2–150 characters).");
 if(!Number.isSafeInteger(cents)||cents<0||cents>1000000)throw Error("Price must be between $0 and $10,000.");
 const category=input.category,format=input.format,shipping=input.shipping;
 if(!CATEGORIES.includes(category)||!FORMATS.includes(format)||!SHIPPING.includes(shipping))throw Error("Invalid product type, format, or shipping method.");
 const tracked=input.trackStock===true, stock=Number(input.stock);
 if(tracked && (!Number.isSafeInteger(stock)||stock<0||stock>1000000))throw Error("Enter a valid stock quantity.");
 const pay=squareUrl(input.squarePaymentUrl);
 if(pay===null)throw Error("Enter a valid HTTPS Square payment link or leave it blank.");
 const imageId=str(input.imageId,40);
 if(imageId&&!validId(imageId))throw Error("Invalid uploaded image.");
 const sku=str(input.sku,60);
 if(sku && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,59}$/.test(sku))throw Error("SKU must use letters, numbers, hyphens or dots.");
 const published=input.published===true,preorder=input.preorder===true,comingSoon=input.comingSoon===true;
 return {
  id:prior?.id||uuid(),title,description,category,format,sku,
  author:str(input.author,120),priceCents:cents,shipping,
  tradeMetadata:network.metadata(input.tradeMetadata||{},prior?.tradeMetadata||{}),
  wholesaleMsrpCents:optionalTradePrice(input.wholesaleMsrpCents===undefined?prior?.wholesaleMsrpCents:input.wholesaleMsrpCents),
  wholesaleResaleCents:optionalTradePrice(input.wholesaleResaleCents===undefined?prior?.wholesaleResaleCents:input.wholesaleResaleCents),
  trackStock:tracked,stock:tracked?stock:null,preorder,comingSoon,
  published,tradeVisibility:tradeVisibility.normalizeMode(input.tradeVisibility,prior),squarePaymentUrl:pay,imageId,
  imagePath:prior?.imagePath||"",
  publishAt:prior?.publishAt||null,sourceGiveawayBookId:prior?.sourceGiveawayBookId||null,deletedAt:prior?.deletedAt||null,
  createdAt:prior?.createdAt||new Date().toISOString(),
  updatedAt:new Date().toISOString()
 };
}
function isProductionDeploy(event){
  const ctx=event?.deployContext;
  if(ctx) return ctx==="production";
  return process.env.CONTEXT==="production";
}
async function store(event){
  const {getStore,getDeployStore,connectLambda}=await import("@netlify/blobs");
  if(typeof connectLambda==="function" && event?.blobs)connectLambda(event);
  // Branch/deploy previews must never write to live product records.
  if(isProductionDeploy(event))return getStore({name:"pmf-catalog-live",consistency:"strong"});
  return getDeployStore({name:"pmf-catalog-preview",consistency:"strong"});
}
async function list(storeHandle,{publicOnly=false,tradeOnly=false,classicTradeOnly=false,production=false,includeDeleted=false}={}){
  await seedProductionCatalog(storeHandle,production);
  await seedAdditionalCatalog(storeHandle,production);
  await setReadyForSale(storeHandle,production);
  await correctPreorderFlags(storeHandle,production);
  await publishUpdatedSmileTerms(storeHandle,production);
  await appendMysteryBoxTerms(storeHandle,production);
  await updateMysteryBoxShipping(storeHandle,production);
  let cursor,items=[],pages=0;
  do {
    const response=await storeHandle.list({prefix:"products/",...(cursor?{cursor}:{})});
    for(const b of response.blobs||[]){
      if(items.length>=500) break;
      const value=await storeHandle.get(b.key,{type:"json",consistency:"strong"});
      if(value && (!(publicOnly||tradeOnly||classicTradeOnly)||! /^(?:if love could talk|summer kings)(?:\b|$)/i.test(String(value.title||"").trim())) && (includeDeleted||!value.deletedAt) && (!publicOnly||visible(value)) && (!tradeOnly||tradeVisibility.tradeVisible(value)) && (!classicTradeOnly||tradeVisibility.classicVisible(value)))items.push(value);
    }
    if(items.length>=500)break;
    cursor=response.cursor||undefined;
    pages+=1;
  }while(cursor && pages<15);
  items.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return items;
}
const display=p=>({
  id:p.id,title:p.title,description:p.description,category:p.category,format:p.format,
  publishAt:p.publishAt||null,scheduled:p.published===true&&!!p.publishAt&&Date.parse(p.publishAt)>Date.now(),deletedAt:p.deletedAt||null,author:p.author,priceCents:p.priceCents,sku:p.sku,shipping:p.shipping,
  wholesaleMsrpCents:p.wholesaleMsrpCents??null,wholesaleResaleCents:p.wholesaleResaleCents??null,
  preorder:p.preorder,comingSoon:p.comingSoon===true,stock:p.trackStock?p.stock:null,trackStock:p.trackStock,published:p.published,
  tradeVisibility:tradeVisibility.mode(p),tradePublished:tradeVisibility.tradeVisible(p),tradeMetadata:network.metadata({},p.tradeMetadata||{}),
  squarePaymentUrl:p.squarePaymentUrl,
  imageUrl:p.imageId?"/.netlify/functions/pmf-store-image?id="+encodeURIComponent(p.imageId):(p.imagePath||null),
  imageId:p.imageId,inventoryVersion:p.inventoryVersion??null,createdAt:p.createdAt,updatedAt:p.updatedAt,
  // Preorders are information-only until an inventory-safe sale flow is approved.
  canBuy:visible(p)&&!p.preorder&&!p.comingSoon&&(!p.trackStock||p.stock>0)&&Boolean(p.squarePaymentUrl)
});
module.exports={uuid,validId,normalize,store,list,display,isProductionDeploy};
