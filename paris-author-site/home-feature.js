/* Use the official catalog cover, never a fabricated book cover. */
(() => {
  const cover=document.getElementById("xmiss-cover"), fallback=document.querySelector(".xmiss-fallback");
  function show(img, url, placeholder) {
    if(!img || !url)return;
    img.onload=()=>{img.hidden=false;if(placeholder)placeholder.hidden=true;};
    img.onerror=()=>{img.hidden=true;if(placeholder)placeholder.hidden=false;};
    img.src=url;
  }
  fetch("/.netlify/functions/pmf-store-products",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{
    const matches=(d.products||[]).filter(p=>/^xmiss(?:\s*[:–—-]|$)/i.test(String(p.title||"").trim())&&p.imageUrl);
    const p=matches.find(p=>p.format==="Paperback")||matches[0];if(p)show(cover,p.imageUrl,fallback);
  }).catch(()=>{});
  const portrait=document.getElementById("author-photo");
  if(portrait)show(portrait,"images/author-portrait.jpg",document.getElementById("author-monogram"));
})();