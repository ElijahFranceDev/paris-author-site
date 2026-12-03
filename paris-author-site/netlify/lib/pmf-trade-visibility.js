"use strict";
const {visible}=require("./pmf-bookstore-release");
const MODES=["auto","on","off"];
const printBook=p=>p?.category==="book"&&["Paperback","Hardcover","Signed edition"].includes(p.format)&&p.shipping!=="digital";
function mode(p){return MODES.includes(p?.tradeVisibility)?p.tradeVisibility:"auto";}
function normalizeMode(input,prior){if(input===undefined)return mode(prior);if(!MODES.includes(input))throw Error("Invalid Bookseller Direct visibility.");return input;}
function tradeVisible(p,now=Date.now()){if(!p||p.deletedAt||!printBook(p)||(p.publishAt&&!(Date.parse(p.publishAt)<=now)))return false;const m=mode(p);return m==="on"||(m==="auto"&&visible(p,now));}
function classicVisible(p,now=Date.now()){return visible(p,now)&&tradeVisible(p,now);}
module.exports={MODES,printBook,mode,normalizeMode,tradeVisible,classicVisible};
