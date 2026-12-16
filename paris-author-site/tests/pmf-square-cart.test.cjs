const test=require("node:test");
const assert=require("node:assert/strict");
const {parseCart,calculateOrder,squareRequest,CartError}=require("../netlify/lib/pmf-square-cart.js");
const book={id:"0ca10d9e-841e-4d28-8582-c817c6c2c801",title:"The Quiet Days",priceCents:2899,published:true,preorder:false,trackStock:false,shipping:"free-us"};
const merch={id:"f4abf206-86fa-4f1b-9e62-4cf1dd002345",title:"P.M. France Bookmark",priceCents:299,published:true,preorder:false,trackStock:false,shipping:"square-calculated"};
const item=(p,q=1)=>({id:p.id,quantity:q});
test("a five-item cart becomes one itemized Square checkout with verified prices",()=>{
 const items=parseCart([item(book,2),item(merch,3)]);
 const order=calculateOrder(items,[book,merch]);
 assert.equal(order.subtotalCents,6695);
 assert.equal(order.shippingCents,499);
 assert.equal(order.totalCents,7194);
 const request=squareRequest(order,"SQUARE_LOC","https://parisfrance.shop","test-idempotency-key");
 assert.equal(request.order.line_items.length,2);
 assert.deepEqual(request.order.line_items.map(i=>i.quantity),["2","3"]);
 assert.deepEqual(request.order.line_items.map(i=>i.base_price_money.amount),[2899,299]);
 assert.equal(request.checkout_options.shipping_fee.charge.amount,499);
 assert.equal(request.checkout_options.ask_for_shipping_address,true);
 assert.equal(request.idempotency_key,"test-idempotency-key");
});
test("legacy free-us products now receive one physical order fee",()=>{
 const o=calculateOrder(parseCart([item(book,5)]),[book]);
 const payload=squareRequest(o,"location","https://parisfrance.shop","fake-request");
 assert.equal(o.subtotalCents,14495);
 assert.equal(o.shippingCents,499);
 assert.equal(payload.checkout_options.shipping_fee.charge.amount,499);
});
test("obsolete fee overrides cannot change the merchant-approved shipping rate",()=>{
 assert.equal(calculateOrder(parseCart([item(merch)]),[merch],{flatShippingCents:399}).shippingCents,499);
});
test("digital formats with stale free-us tags are not charged shipping or asked for addresses",()=>{
 for(const format of ["Ebook","Digital product"]){
  const digital={...book,format,shipping:"free-us"};
  const order=calculateOrder(parseCart([item(digital,2)]),[digital],{atomicStock:true});
  assert.equal(order.shippingCents,0);
  assert.equal(order.needsShipping,false);
  assert.equal(order.items[0].shipping,"digital");
  const req=squareRequest(order,"location","https://parisfrance.shop","digital-order");
  assert.equal(req.checkout_options.ask_for_shipping_address,false);
  assert.equal(req.checkout_options.shipping_fee,undefined);
 }
});
test("prices in browser are ignored and server catalog controls total",()=>{
 const raw=[{id:book.id,quantity:1,priceCents:1,price:-1000}];
 const order=calculateOrder(parseCart(raw),[book]);
 assert.equal(order.totalCents,3398);
});
test("unpublished and preorder products are never payable",()=>{
 assert.throws(()=>calculateOrder(parseCart([item(book)]),[{...book,published:false}]),/no longer listed/);
 assert.throws(()=>calculateOrder(parseCart([item(book)]),[{...book,preorder:true}]),/preorder is not open/);
});
test("tracked stock products are paused until reservations protect inventory",()=>{
 assert.throws(()=>calculateOrder(parseCart([item(book)]),[{...book,trackStock:true,stock:25}]),/protected stock reservation/);
});
test("invalid quantities and duplicate IDs are rejected",()=>{
 assert.throws(()=>parseCart([item(book,11)]),/invalid product/);
 assert.throws(()=>parseCart([item(book),item(book)]),/invalid product/);
 assert.throws(()=>parseCart([]),/1–20/);
});
test("digital products cannot mix with shipped items before fulfillment rules",()=>{
 const digital={...merch,shipping:"digital"};
 assert.throws(()=>calculateOrder(parseCart([item(book),item(digital)]),[book,digital]),/separately/);
});

test("one $4.99 fee covers one or multiple physical items",()=>{
 const orderSingle=calculateOrder(parseCart([item(merch,1)]),[merch]);
 const orderMultiple=calculateOrder(parseCart([item(merch,7)]),[merch]);
 assert.equal(orderSingle.shippingCents,499);
 assert.equal(orderMultiple.shippingCents,499);
 assert.equal(orderMultiple.totalCents,7*299+499);
});
test("legacy free-us items combined with standard items charge $4.99 once",()=>{
 const order=calculateOrder(parseCart([item(book,4),item(merch,2)]),[book,merch]);
 assert.equal(order.shippingCents,499);
 assert.equal(order.totalCents,4*2899+2*299+499);
});
