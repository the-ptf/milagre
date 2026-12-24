// Plain JavaScript: the packaged Electron main process loads it from node_modules, where Node does not strip types.
export const ARTIFACT_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https:",
  "img-src data: blob: https:",
  "font-src data: https:",
  "media-src data: blob: https:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export const DESIGN_CODE_HOSTS = ["https://unpkg.com", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com", "https://esm.sh"];

export const DESIGN_CODE_CSP = ARTIFACT_CSP.replace("script-src 'unsafe-inline'", `script-src 'unsafe-inline' 'unsafe-eval' ${DESIGN_CODE_HOSTS.join(" ")}`);

/**
 * The policy with `assets` (the viewer's file source) also allowed for images, media and fonts. `code` selects the
 * interactive design policy.
 */
export function artifactCsp(assets = "", { code = false } = {}) {
  const policy = code ? DESIGN_CODE_CSP : ARTIFACT_CSP;
  if (!assets) return policy;
  return policy.replace(/(^|; )(img-src|media-src|font-src) ([^;]*)/g, `$1$2 $3 ${assets}`);
}

const PINNED = /@\d+\.\d+\.\d+|\/ajax\/libs\/[^/]+\/\d+\.\d+\.\d+/;
const SCRIPT_SOURCE = /<script\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

const CDN_ADDRESS = /(?:https?:)?\/\/(?:unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|esm\.sh)(\/[^\s"'`<>()\\]*)?/gi;

/** Returns the problems, empty when there are none. An address the design assembles at run time can still pass. */
export function checkDesignCode(html) {
  const problems = [];
  for (const match of html.matchAll(SCRIPT_SOURCE)) {
    const source = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    let url;
    try {
      url = new URL(source);
    } catch {
      problems.push(
        `${source || "A script"} isn't a full address. Load libraries from ${DESIGN_CODE_HOSTS.join(", ")}, and write the design's own code inline.`,
      );
      continue;
    }
    if (!DESIGN_CODE_HOSTS.includes(url.origin)) problems.push(`${source} isn't on an allowed CDN (${DESIGN_CODE_HOSTS.join(", ")}).`);
  }
  const unpinned = new Set();
  for (const match of html.matchAll(CDN_ADDRESS)) if (!PINNED.test(match[1] ?? "/")) unpinned.add(match[0]);
  for (const address of unpinned) problems.push(`${address} has no exact version. Pin it, such as react@18.3.1.`);
  return problems;
}

/**
 * The design's HTML with the policy first after the doctype: searching for <head> could land inside a comment or a
 * script string.
 * A <meta> ahead of <html> still goes into the head.
 */
export function artifactDocument(html, { page = false, diagrams = "", assets = "", code = false } = {}) {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${artifactCsp(assets, { code })}">`;
  const doctype = /^(?:\s|<!--[\s\S]*?-->)*<!doctype[^>]*>/i.exec(html);
  const at = doctype ? doctype[0].length : 0;
  const bare = /<html[\s>]/i.test(html) ? "" : '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
  const pele = diagrams && hasDiagrams(html) ? `<script>${diagrams}</script>` : "";
  const helper = page ? `<script>${ARTIFACT_PAGE_SCRIPT}</script>` : "";
  const still = code ? `<script>${DESIGN_STILL_SCRIPT}</script>` : "";
  return `${doctype ? html.slice(0, at) : "<!doctype html>"}${policy}${bare}${ESCAPE_OUT}${still}${pele}${helper}${html.slice(at)}`;
}

export function hasDiagrams(html) {
  return /\sclass\s*=\s*["']?[^"'>]*\b(?:mermaid|language-mermaid)\b/i.test(html);
}

export const ARTIFACT_PAGE = "milagre:artifact-page";

/**
 * Helper inside an Artifact page: renders Mermaid blocks with Pele and, for a viewer that sends `mode`, draws pins and
 * reports press, zoom, fit, key, size and anchor messages.
 */
export const ARTIFACT_PAGE_SCRIPT = String.raw`(function(){
if(window.__milagrePage)return;window.__milagrePage=1;
var KEY="${ARTIFACT_PAGE}",d=document,root=d.documentElement,P=null;
var pins=[],watch=null,input="",commenting=false,cursor="",scale=1,host=null,shadow=null,cover=null,nodes=new Map(),frame=0,lastSize="",lastAnchor="",observing=false,hold=0,held=null,swallow=0,flatText=null,markBox=null,dragFrom=null,live=null,picked=false,draft="#e8890c",sel=null;
function post(m){m.milagre=KEY;try{parent.postMessage(m,"*")}catch(e){}}
function unit(v){v=+v;return v>0?(v<1?v:1):0}
function later(){if(!frame)frame=requestAnimationFrame(paint)}
function backdrop(el){for(var n=el;n&&n.nodeType===1;n=n.parentElement){var c=getComputedStyle(n).backgroundColor;if(c&&c!=="transparent"&&!/^rgba\(.*,\s*0\)$/.test(c))return c}return "#ffffff"}
function theme(el){var s=getComputedStyle(el);if(!el.__themed){if(s.getPropertyValue("--pele-bg").trim())return;el.__themed=1;el.__font=!s.getPropertyValue("--pele-font").trim()}
var fg=s.color,bg=backdrop(el),mix=function(p){return "color-mix(in srgb, "+fg+" "+p+"%, "+bg+")"},set=function(k,v){el.style.setProperty(k,v)};
set("--pele-bg",bg);set("--pele-fg",fg);set("--pele-line",fg);set("--pele-muted",mix(62));set("--pele-surface",mix(6));set("--pele-surface-alt",mix(11));set("--pele-border",mix(38));if(el.__font)set("--pele-font",s.fontFamily)}
var drawn=[];
function diagrams(){P=window.pele;if(!P||!P.mount)return;var found=d.querySelectorAll("pre.mermaid,div.mermaid,code.language-mermaid");
for(var i=0;i<found.length;i++){var el=found[i],box=el.localName==="code"&&el.parentElement&&el.parentElement.localName==="pre"?el.parentElement:el;if(el.__milagre||box.__milagre)continue;el.__milagre=box.__milagre=1;var text=el.textContent||"";if(!text.trim())continue;
var holder=d.createElement("div"),cs=getComputedStyle(box);holder.className=box===el?el.className:"mermaid";holder.__milagre=1;holder.setAttribute("data-milagre-diagram","");if(box.id)holder.id=box.id;holder.style.marginTop=cs.marginTop;holder.style.marginBottom=cs.marginBottom;box.replaceWith(holder);theme(holder);drawn.push(holder);
try{P.mount(holder,text)}catch(e){holder.textContent=text}}}
function retheme(){for(var i=0;i<drawn.length;i++)if(drawn[i].__themed)theme(drawn[i])}
function size(){var sw=root.scrollWidth,cw=root.clientWidth,key=sw+"x"+cw;if(key!==lastSize){lastSize=key;post({t:"size",sw:sw,cw:cw})}}
function extent(){var b=d.body;return {w:Math.max(root.scrollWidth,b?b.scrollWidth:0)||1,h:Math.max(root.scrollHeight,b?b.scrollHeight:0)||1}}
function find(a){var at=a.lastIndexOf("@");if(at<0)return null;var steps=a.slice(0,at).split("/").filter(Boolean),f=a.slice(at+1).split(","),cur=d.body,i=0;
if(steps[0]&&steps[0].charAt(0)==="#"){cur=d.getElementById(steps[0].slice(1));i=1}
for(;cur&&i<steps.length;i++){var m=/^([A-Za-z][A-Za-z0-9-]*):(\d+)$/.exec(steps[i]);if(!m)return null;var n=+m[2],next=null;for(var c=cur.firstElementChild;c;c=c.nextElementSibling)if(c.localName===m[1]&&--n===0){next=c;break}cur=next}
return cur?{el:cur,fx:unit(f[0]),fy:unit(f[1])}:null}
function spot(p){if(typeof p.a==="string"&&p.a){var hit=find(p.a);if(hit){var r=hit.el.getBoundingClientRect();if(r.width||r.height)return {x:r.left+scrollX+hit.fx*r.width,y:r.top+scrollY+hit.fy*r.height}}}var e=extent();return {x:unit(p.x)*e.w,y:unit(p.y)*e.h}}
function anchor(el,cx,cy){var r=el.getBoundingClientRect();if(!r.width||!r.height)return "";var steps=[],n=el;
while(n&&n!==d.body&&n!==root&&steps.length<40){if(n.id&&/^[A-Za-z][\w-]{0,63}$/.test(n.id)&&d.querySelectorAll("#"+n.id).length===1){steps.unshift("#"+n.id);break}var i=1;for(var s=n.previousElementSibling;s;s=s.previousElementSibling)if(s.localName===n.localName)i++;if(!/^[A-Za-z][A-Za-z0-9-]*$/.test(n.localName))return "";steps.unshift(n.localName+":"+i);n=n.parentElement}
if(!steps.length||(n!==d.body&&steps[0].charAt(0)!=="#"))return "";var k=function(v){return Math.round(unit(v)*1e4)/1e4};return steps.join("/")+"@"+k((cx-r.left)/r.width)+","+k((cy-r.top)/r.height)}
function words(s){return String(s||"").replace(/["\s]+/g," ").trim()}
function near(el){var block=el.closest?el.closest("h1,h2,h3,h4,h5,h6,p,li,dt,dd,th,td,caption,figcaption,blockquote,label,button,a,summary,[data-id]"):null,t=words(block?block.textContent:"");
if(!t){var own=words(el.textContent);t=own.length<=200?own:""}if(!t&&el.getAttribute)t=words(el.getAttribute("aria-label")||el.getAttribute("alt")||el.getAttribute("title"));
return t.length>80?t.slice(0,79).replace(/\s+\S*$/,"")+"\u2026":t}
function under(cx,cy){if(host)host.style.display="none";var el=d.elementFromPoint(cx,cy);if(host)host.style.display="";return el}
function press(cx,cy){var el=under(cx,cy);if(!el)return;var e=extent(),inner=el!==d.body&&el!==root;post({t:"press",x:unit((cx+scrollX)/e.w),y:unit((cy+scrollY)/e.h),a:inner?anchor(el,cx,cy):"",near:inner?near(el):"",sx:cx,sy:cy})}
function flat(){if(flatText)return flatText;var w=d.createTreeWalker(d.body||root,4,{acceptNode:function(n){var p=n.parentElement;return !p||p.closest("script,style,noscript,textarea,milagre-pins")?2:1}}),s="",m=[],n;
while((n=w.nextNode())){var v=n.nodeValue;for(var i=0;i<v.length;i++){var c=v.charAt(i);if(!/\s/.test(c)){s+=c;m.push(n,i)}}}return flatText={s:s,m:m}}
function locate(p){if(typeof p.q!=="string")return null;var q=p.q.replace(/\s+/g,"");if(!q)return null;var f=flat(),inside=null,at=-1,first=-1;if(typeof p.a==="string"&&p.a){var hit=find(p.a);if(hit)inside=hit.el}
for(var i=f.s.indexOf(q);i>=0;i=f.s.indexOf(q,i+1)){if(first<0)first=i;if(!inside||inside.contains(f.m[2*i])){at=i;break}}if(at<0)at=first;if(at<0)return null;
try{var r=d.createRange(),e=at+q.length-1;r.setStart(f.m[2*at],f.m[2*at+1]);r.setEnd(f.m[2*e],f.m[2*e+1]+1);return r}catch(x){return null}}
function marks(list,on){if(!shadow)return;if(!markBox){markBox=d.createElement("div");markBox.className="marks";shadow.insertBefore(markBox,shadow.firstChild.nextSibling)}var out=[];
function add(r,a){var rs=r.getClientRects();for(var i=0;i<rs.length;i++){var b=rs[i];if(b.width<1)continue;out.push('<div style="position:absolute;left:'+(b.left+scrollX)+'px;top:'+(b.top+scrollY)+'px;width:'+b.width+'px;height:'+b.height+'px;background:rgba(0,125,243,'+a+');border-radius:2px"></div>')}}
list.forEach(function(r){add(r,.18)});on.forEach(function(r){add(r,.32)});var html=out.join("");if(html!==markBox.__html){markBox.__html=html;markBox.innerHTML=html}}
function caret(x,y){if(host)host.style.display="none";var c=null;try{if(d.caretRangeFromPoint)c=d.caretRangeFromPoint(x,y);else if(d.caretPositionFromPoint){var cp=d.caretPositionFromPoint(x,y);if(cp){c=d.createRange();c.setStart(cp.offsetNode,cp.offset)}}}catch(e){}if(host)host.style.display="";return c}
function span(x0,y0,x1,y1){var a=caret(x0,y0),b=caret(x1,y1);if(!a||!b)return null;var back=a.compareBoundaryPoints(Range.START_TO_START,b)>0,from=back?b:a,to=back?a:b,r=d.createRange();try{r.setStart(from.startContainer,from.startOffset);r.setEnd(to.startContainer,to.startOffset);snap(r)}catch(e){return null}return r.collapsed?null:r}
function snap(r){var W=/[0-9A-Za-z\u00C0-\u024F%]/,s=r.startContainer,o=r.startOffset,e=r.endContainer,f=r.endOffset;
if(s.nodeType===3){while(o>0&&W.test(s.nodeValue.charAt(o-1)))o--;r.setStart(s,o)}if(e.nodeType===3){while(f<e.nodeValue.length&&W.test(e.nodeValue.charAt(f)))f++;r.setEnd(e,f)}}
function words400(r){return String(r).replace(/\s+/g," ").trim().slice(0,400)}
function startOf(r){var n=r.startContainer;return n.nodeType===1?n:n.parentElement}
function quoted(r,q){var b=r.getClientRects()[0]||r.getBoundingClientRect(),n=startOf(r),e=extent();if(!n||(host&&host.contains(n)))return;post({t:"press",x:unit((b.left+scrollX)/e.w),y:unit((b.top+scrollY)/e.h),a:anchor(n,b.left+1,b.top+1),near:near(n),q:q,sx:b.left,sy:b.top,sb:b.bottom})}
function selected(){var s=getSelection(),r=s&&!s.isCollapsed&&s.rangeCount?s.getRangeAt(0):null,q=r?words400(r):"",n=r&&startOf(r);
if(!q||!n||(host&&host.contains(n))){if(picked){picked=false;post({t:"select",q:""})}return}picked=true;var b=r.getClientRects()[0]||r.getBoundingClientRect(),u=r.getBoundingClientRect(),e=extent();
post({t:"select",q:q,a:anchor(n,b.left+1,b.top+1),near:near(n),x:unit((b.left+scrollX)/e.w),y:unit((b.top+scrollY)/e.h),sx:u.left+u.width/2,sy:u.top,sb:u.bottom})}
function mount(){if(host&&host.isConnected)return;if(!host){host=d.createElement("milagre-pins");host.style.cssText="all:initial;position:absolute;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483647;pointer-events:none";shadow=host.attachShadow({mode:"closed"});
shadow.innerHTML='<style>.marks{position:absolute;left:0;top:0;pointer-events:none}.cover{position:fixed;inset:0;display:none;pointer-events:auto;background:transparent}.pin{position:absolute;left:0;top:0;display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:24px;height:24px;border-radius:0 12px 12px 12px;font:600 11px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;box-shadow:0 0 0 1.5px #fff,0 1px 3px rgba(0,0,0,.3);transform-origin:0 0;cursor:pointer;pointer-events:auto;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}.area{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px dashed;border-radius:6px;pointer-events:none}.sel{position:fixed;display:none;box-sizing:border-box;border:1.5px dashed;border-radius:6px;pointer-events:none}</style><div class="cover"></div><div class="sel"></div>';
cover=shadow.querySelector(".cover");sel=shadow.querySelector(".sel");
var mouse=function(e){return e.pointerType==="mouse"};
cover.addEventListener("pointerdown",function(e){if(!mouse(e))return;dragStart(e.clientX,e.clientY);try{cover.setPointerCapture(e.pointerId)}catch(x){}});
cover.addEventListener("pointermove",function(e){if(!mouse(e))return;if(dragFrom&&dragFrom.box)sketch(e.clientX,e.clientY);else dragMove(e.clientX,e.clientY)});
cover.addEventListener("pointerup",function(e){if(!mouse(e))return;e.preventDefault();e.stopPropagation();finish(e.clientX,e.clientY)});
cover.addEventListener("pointercancel",function(e){if(mouse(e))finish(NaN,NaN)});
cover.addEventListener("touchstart",function(e){if(e.touches.length!==1)return finish(NaN,NaN);var t=e.touches[0];dragStart(t.clientX,t.clientY)},{passive:true});
cover.addEventListener("touchmove",function(e){var f=dragFrom,t=e.touches[0];if(!f||!t)return;if(f.box){if(e.cancelable)e.preventDefault();sketch(t.clientX,t.clientY);return}if(!f.moved&&Math.abs(t.clientY-f.y)>Math.abs(t.clientX-f.x)+4)return dragEnd(NaN,NaN);if(e.cancelable)e.preventDefault();dragMove(t.clientX,t.clientY)},{passive:false});
cover.addEventListener("touchend",function(e){var t=e.changedTouches[0];if(!dragFrom||!t)return;e.preventDefault();finish(t.clientX,t.clientY)},{passive:false});
cover.addEventListener("touchcancel",function(){finish(NaN,NaN)})}root.appendChild(host)}
function dragStart(x,y){var f=dragFrom={x:x,y:y,moved:false};f.hold=setTimeout(function(){if(dragFrom!==f||f.moved)return;f.box=true;post({t:"hold"})},300);root.classList.add("milagre-picking")}
function finish(x,y){if(dragFrom&&dragFrom.box)boxEnd(x,y);else dragEnd(x,y)}
function dragMove(x,y){var f=dragFrom;if(!f)return false;if(!f.moved&&Math.abs(x-f.x)+Math.abs(y-f.y)<6)return false;f.moved=true;clearTimeout(f.hold);live=span(f.x,f.y,x,y);later();return true}
function rect(f,x,y){return {l:Math.min(f.x,x),t:Math.min(f.y,y),w:Math.abs(x-f.x),h:Math.abs(y-f.y)}}
function sketch(x,y){var r=rect(dragFrom,x,y);sel.style.display="block";sel.style.borderColor=draft;sel.style.background="color-mix(in srgb,"+draft+" 8%,transparent)";sel.style.left=r.l+"px";sel.style.top=r.t+"px";sel.style.width=r.w+"px";sel.style.height=r.h+"px"}
function boxEnd(x,y){var f=dragFrom;dragFrom=null;sel.style.display="none";root.classList.remove("milagre-picking");if(!f||isNaN(x))return;var r=rect(f,x,y);if(r.w<12||r.h<12)return press(f.x,f.y);var el=under(r.l+1,r.t+1);if(!el)return;var e=extent(),inner=el!==d.body&&el!==root;post({t:"press",x:unit((r.l+scrollX)/e.w),y:unit((r.t+scrollY)/e.h),w:unit(r.w/e.w),h:unit(r.h/e.h),a:inner?anchor(el,r.l+1,r.t+1):"",near:inner?near(el):"",sx:r.l,sy:r.t,sb:r.t+r.h})}
function dragEnd(x,y){var f=dragFrom,r=live;dragFrom=null;if(f)clearTimeout(f.hold);live=null;root.classList.remove("milagre-picking");if(!f)return;later();if(isNaN(x))return;var q=f.moved&&r?words400(r):"";if(q)quoted(r,q);else if(!f.moved)press(x,y)}
function tapped(e){e.preventDefault();e.stopPropagation();var r=this.getBoundingClientRect();post({t:"pin",k:this.__k,sx:r.left,sy:r.top})}
function paint(){frame=0;if(!pins.length&&!commenting&&!host)return;mount();cover.style.display=commenting?"block":"none";cover.style.cursor=cursor||"crosshair";var seen={},list=[],on=live?[live]:[];
for(var i=0;i<pins.length;i++){var p=pins[i],k=String(p.k),el=nodes.get(k);seen[k]=1;if(!el){el=d.createElement("div");el.className="pin";el.setAttribute("role","button");el.addEventListener("click",tapped);shadow.appendChild(el);nodes.set(k,el)}
el.__k=k;el.textContent=String(p.n==null?"":p.n);el.setAttribute("aria-label",String(p.label||"Comment"));el.style.background=String(p.fill||"#007df3");el.style.color=String(p.ink||"#ffffff");var range=p.hide?null:locate(p),first=range&&range.getClientRects()[0],at=first?{x:first.left+scrollX,y:first.top+scrollY}:spot(p);el.__at=at;el.__lh=first?first.height:0;el.__range=range;el.__hide=!!p.hide;if(range)(p.on?on:list).push(range);
el.style.display=p.hide||range?"none":"flex";el.style.transform="translate("+at.x+"px,"+at.y+"px) scale("+1/scale+")";area(el,p,at)}
nodes.forEach(function(el,k){if(!seen[k]){if(el.__area)el.__area.remove();el.remove();nodes.delete(k)}});marks(list,on);report()}
function area(el,p,at){var w=unit(p.w),h=unit(p.h);if(!(w>0&&h>0)){if(el.__area){el.__area.remove();el.__area=null}return}var a=el.__area;if(!a){a=el.__area=d.createElement("div");a.className="area";shadow.insertBefore(a,cover)}var e=extent();a.style.borderColor=String(p.line||draft);a.style.borderStyle=p.solid?"solid":"dashed";a.style.transform="translate("+at.x+"px,"+at.y+"px)";a.style.width=w*e.w+"px";a.style.height=h*e.h+"px"}
function report(){if(watch===null)return;var el=nodes.get(watch);if(!el||!el.__at)return;var sx=el.__at.x-scrollX,sy=el.__at.y-scrollY,key=Math.round(sx*2)+","+Math.round(sy*2);if(key===lastAnchor)return;lastAnchor=key;post({t:"anchor",k:watch,sx:sx,sy:sy,sb:el.__range?sy+el.__lh:el.__area?sy+parseFloat(el.__area.style.height):null,shown:sx>=0&&sy>=0&&sx<=innerWidth&&sy<=innerHeight})}
function observe(){if(observing)return;observing=true;var ro=new ResizeObserver(function(){size();later()});ro.observe(root);if(d.body)ro.observe(d.body);new MutationObserver(function(){flatText=null;later()}).observe(root,{childList:true,subtree:true,attributes:true,characterData:true});if(d.fonts&&d.fonts.ready)d.fonts.ready.then(later);setInterval(function(){if(pins.length)later()},1000)}
function reveal(k){var el=nodes.get(k);if(!el||!el.__at)return;var still=matchMedia("(prefers-reduced-motion: reduce)").matches;scrollTo({top:Math.max(0,el.__at.y-innerHeight*.14),behavior:still?"auto":"smooth"});lastAnchor="";setTimeout(report,still?0:450)}
function touchStyle(){if(d.getElementById("milagre-touch"))return;var s=d.createElement("style");s.id="milagre-touch";s.textContent="html:not(.milagre-picking){-webkit-touch-callout:none!important;-webkit-user-select:none!important;user-select:none!important}input,textarea,select,[contenteditable],[contenteditable] *{-webkit-user-select:text!important;user-select:text!important}";(d.head||root).appendChild(s)}
addEventListener("message",function(e){if(e.source!==parent)return;var m=e.data;if(!m||typeof m!=="object"||m.milagre!==KEY)return;
if(m.t==="mode"){input=m.input==="touch"?"touch":"mouse";commenting=!!m.comment;if(typeof m.draft==="string")draft=m.draft;cursor=typeof m.cursor==="string"?m.cursor:"";if(input==="touch")touchStyle();later()}
else if(m.t==="pins"){pins=Array.isArray(m.pins)?m.pins.filter(function(p){return p&&(typeof p.k==="string"||typeof p.k==="number")}):[];watch=m.watch==null?null:String(m.watch);lastAnchor="";observe();later()}
else if(m.t==="unselect"){picked=false;try{getSelection().removeAllRanges()}catch(x){}}
else if(m.t==="scale"){var from=scale;scale=Math.min(8,Math.max(.05,+m.s||1));if(typeof m.cx==="number"&&typeof m.cy==="number"){var px=scrollX+m.cx,py=scrollY+m.cy,nx=m.cx*from/scale,ny=m.cy*from/scale;requestAnimationFrame(function(){requestAnimationFrame(function(){scrollTo(px-nx,py-ny)})})}later()}
else if(m.t==="reveal"){paint();reveal(String(m.k))}});
addEventListener("scroll",report,{passive:true});
addEventListener("resize",function(){size();later()});
addEventListener("wheel",function(e){if(!e.ctrlKey)return;e.preventDefault();post({t:"zoom",dy:e.deltaY,cx:e.clientX,cy:e.clientY})},{passive:false,capture:true});
addEventListener("dblclick",function(e){if(input!=="mouse"||commenting)return;var t=e.target;if(t&&t.closest&&t.closest("a,button,input,textarea,select,label,summary,video,audio,[contenteditable],[role=button],[onclick],[tabindex]"))return;var s=getSelection();if(s&&!s.isCollapsed&&String(s).trim())return;post({t:"fit"})},true);
addEventListener("keydown",function(e){if(e.key!=="c"&&e.key!=="C")return;if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.repeat||e.isComposing||e.defaultPrevented||!input)return;var t=e.target;if(t&&t.closest&&t.closest("input,textarea,select,[contenteditable]:not([contenteditable=false])"))return;post({t:"key",key:"c"})},true);
d.addEventListener("touchstart",function(e){if(input!=="touch"||commenting)return;clearTimeout(hold);held=null;if(e.touches.length!==1||e.target===host)return;var t=e.touches[0];held={x:t.clientX,y:t.clientY};hold=setTimeout(function(){var h=held;held=null;if(!h)return;swallow=Date.now();try{getSelection().removeAllRanges()}catch(x){}press(h.x,h.y)},450)},{passive:true,capture:true});
d.addEventListener("touchmove",function(e){if(!held)return;var t=e.touches[0];if(e.touches.length!==1||!t||Math.abs(t.clientX-held.x)>10||Math.abs(t.clientY-held.y)>10){clearTimeout(hold);held=null}},{passive:true,capture:true});
function release(){clearTimeout(hold);held=null}
d.addEventListener("touchend",release,{passive:true,capture:true});d.addEventListener("touchcancel",release,{passive:true,capture:true});
d.addEventListener("click",function(e){if(swallow&&Date.now()-swallow<800){swallow=0;e.preventDefault();e.stopPropagation()}},true);
d.addEventListener("click",function(e){if(!e.isTrusted||e.defaultPrevented||!input||commenting)return;var a=e.target.closest&&e.target.closest("a[download][href]");if(!a)return;e.preventDefault();post({t:"download",href:a.getAttribute("href"),name:a.download||""})});
d.addEventListener("contextmenu",function(e){if(input==="touch")e.preventDefault()},true);
d.addEventListener("mouseup",function(){if(input==="mouse"&&!commenting)setTimeout(selected,0)},true);
d.addEventListener("selectionchange",function(){if(!picked||input!=="mouse")return;var s=getSelection();if(!s||s.isCollapsed)selected()});
d.addEventListener("click",function(e){if(commenting||!input||(swallow&&Date.now()-swallow<800))return;var s=getSelection();if(s&&!s.isCollapsed)return;var found=null;
nodes.forEach(function(el,k){if(found||!el.__range||el.__hide)return;var rs=el.__range.getClientRects();for(var i=0;i<rs.length;i++){var b=rs[i];if(e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom){found=k;break}}});
if(found===null)return;e.preventDefault();e.stopPropagation();var hit=nodes.get(found),at=hit.__at;post({t:"pin",k:found,sx:at.x-scrollX,sy:at.y-scrollY,sb:at.y-scrollY+hit.__lh})},true);
function boot(){diagrams();size();if(window.pele)new MutationObserver(diagrams).observe(d.body||root,{childList:true,subtree:true});post({t:"ready"})}
addEventListener("load",function(){retheme();size();later()});
if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",boot);else boot();
})()`;

export const ARTIFACT_ESCAPE = "milagre:artifact-escape";
export const ARTIFACT_ESCAPE_SCRIPT = `addEventListener("keydown",function(e){if(e.key==="Escape")parent.postMessage("${ARTIFACT_ESCAPE}","*")},true)`;
const ESCAPE_OUT = `<script>${ARTIFACT_ESCAPE_SCRIPT}</script>`;

/** The longest still picture a viewer takes from a design. */
export const DESIGN_STILL_LIMIT = 4_000_000;

/**
 * Runs inside an interactive design. Asked once by its viewer (`{milagreStill: 1}`), it waits for the page to settle and
 * answers `{milagreStill: 1, html}`: the page as drawn, with no scripts and its animations at rest, or null when it can't
 * be copied. A viewer shows it in a frame that runs nothing (`sandbox=""`) in place of the running design.
 */
export const DESIGN_STILL_SCRIPT = `(function(){
var asked=false,REST="*,*::before,*::after{animation-delay:-600s!important;animation-play-state:paused!important;transition:none!important;caret-color:transparent!important}";
function rules(sheet){return Array.prototype.map.call(sheet.cssRules,function(rule){return rule.cssText}).join(" ")}
function sheetStyle(text){var el=document.createElement("style");el.textContent=text;return el}
function drawing(from){var image=document.createElement("img"),box=getComputedStyle(from);["id","class","style"].forEach(function(name){if(from.hasAttribute(name))image.setAttribute(name,from.getAttribute(name))});
image.style.width=box.width;image.style.height=box.height;image.src=from.toDataURL();return image}
function copyState(from,to){var name=from.localName;
if(name==="canvas"){try{to.replaceWith(drawing(from))}catch(e){}}
else if(name==="input"){if(from.type==="checkbox"||from.type==="radio")to.toggleAttribute("checked",from.checked);else if(from.type!=="file"&&from.type!=="password")to.setAttribute("value",from.value)}
else if(name==="textarea")to.textContent=from.value;
else if(name==="option")to.toggleAttribute("selected",from.selected);
else if(name==="style"&&!from.textContent.trim()&&from.sheet)to.textContent=rules(from.sheet)}
function picture(){var root=document.documentElement,copy=root.cloneNode(true),from=root.querySelectorAll("*"),to=copy.querySelectorAll("*"),head=copy.querySelector("head")||copy;
for(var i=0;i<from.length;i++)copyState(from[i],to[i]);
copy.querySelectorAll("script,noscript").forEach(function(el){el.remove()});
(document.adoptedStyleSheets||[]).forEach(function(sheet){head.appendChild(sheetStyle(rules(sheet)))});head.appendChild(sheetStyle(REST));
return "<!doctype html>"+copy.outerHTML}
function answer(){var html=null;try{html=picture()}catch(e){}parent.postMessage({milagreStill:1,html:html&&html.length<=${DESIGN_STILL_LIMIT}?html:null},"*")}
function settle(){var start=performance.now(),changed=start,seen=new MutationObserver(function(){changed=performance.now()});seen.observe(document.documentElement,{childList:true,subtree:true,attributes:true,characterData:true});
(function wait(){var now=performance.now();if(now-changed<400&&now-start<3000){setTimeout(wait,100);return}seen.disconnect();answer()})()}
addEventListener("message",function(e){if(e.source!==parent||!e.data||e.data.milagreStill!==1)return;e.stopImmediatePropagation();if(!asked){asked=true;settle()}},true);
})()`;

const attribute = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/**
 * The phone's go-between for an Artifact page: forwards the helper's known fields through ReactNativeWebView;
 * `milagreArtifact.run(command)` hands the app's commands to the page.
 */
export const ARTIFACT_SHELL_SCRIPT = String.raw`(function(){
var frame=document.querySelector("iframe"),KEY="${ARTIFACT_PAGE}",NUMBERS=["x","y","w","h","sx","sy","sb","sw","cw","dy","cx","cy"],TEXTS=["t","k","a","near","q","key","href","name"];
function app(m){var b=window.ReactNativeWebView;if(b&&b.postMessage)b.postMessage(JSON.stringify(m))}
addEventListener("message",function(e){if(!frame||e.source!==frame.contentWindow)return;var d=e.data;if(!d||typeof d!=="object"||d.milagre!==KEY||typeof d.t!=="string")return;if(d.t==="download"&&!navigator.userActivation.isActive)return;var m={};
NUMBERS.forEach(function(n){if(typeof d[n]==="number"&&isFinite(d[n]))m[n]=d[n]});TEXTS.forEach(function(n){if(typeof d[n]==="string")m[n]=d[n].slice(0,600)});if(typeof d.shown==="boolean")m.shown=d.shown;
var v=window.visualViewport;if(v&&typeof m.sx==="number"&&typeof m.sy==="number"){m.sx=(m.sx-v.offsetLeft)*v.scale;m.sy=(m.sy-v.offsetTop)*v.scale}app(m)});
window.milagreArtifact={run:function(c){if(!frame||!c||typeof c!=="object")return;c.milagre=KEY;frame.contentWindow.postMessage(c,"*")}};
})()`;

/**
 * A page showing the design in a sandboxed frame with an opaque origin, for web views with no sandbox of their own (the
 * phone's).
 */
export function artifactShell(html, { diagrams = "", assets = "" } = {}) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${artifactCsp(assets)}; frame-src 'none'"><style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(artifactDocument(html, { page: true, diagrams, assets }))}"></iframe><script>${ARTIFACT_SHELL_SCRIPT}</script></body></html>`;
}

/**
 * Runs inside an interactive design's frame on the phone. While the person comments, a touch that starts on content
 * that takes drags itself (a slider, a scrolling area, a draggable or an element that claims touches with touch-action)
 * stays with the design, as does a swipe on a page that scrolls until a second finger lands; every other touch is kept
 * from the design and handed to the canvas as page coordinates, to pan, pinch, pin or mark. Taps never click the design
 * while commenting.
 */
export const DESIGN_FRAME_ROUTER = `(function(){
var on=false,ours=new Set(),theirs=new Set(),paged=new Map(),seized=new Set(),touches=new Set(),scrolling=new Set(),css=document.createElement("style");
css.textContent="html.milagre-commenting,html.milagre-commenting *{-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}";
function grabs(el){for(;el&&el.nodeType===1&&el!==document.body&&el!==document.documentElement;el=el.parentElement||el.getRootNode().host){
if(el.tagName==="INPUT"&&el.type==="range"||el.getAttribute("draggable")==="true"||el.getAttribute("role")==="slider")return true;
var c=getComputedStyle(el);if(c.touchAction&&c.touchAction!=="auto"&&c.touchAction!=="manipulation")return true;
if(/auto|scroll/.test(c.overflowY)&&el.scrollHeight>el.clientHeight+1||/auto|scroll/.test(c.overflowX)&&el.scrollWidth>el.clientWidth+1)return true}return scrolls()&&"page"}
function scrolls(){var d=document.scrollingElement||document.documentElement,b=document.body;function free(a){return [document.documentElement,b].every(function(el){return !el||!/hidden|clip/.test(getComputedStyle(el)["overflow"+a])})}
return !!d&&(d.scrollHeight>d.clientHeight+1&&free("Y")||d.scrollWidth>d.clientWidth+1&&free("X"))}
function halt(e){e.preventDefault();e.stopImmediatePropagation()}
function say(e,t,live,page){parent.postMessage({milagreCanvas:1,t:t,id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,at:performance.timeOrigin+e.timeStamp,live:live,page:page===true},"*")}
function seize(){scrolling.forEach(function(id){touches.add(id)})}
function end(e){var t=e.type==="pointerup"?"up":"cancel";paged.delete(e.pointerId);seized.delete(e.pointerId);if(ours.delete(e.pointerId)){halt(e);say(e,t,false)}else if(theirs.delete(e.pointerId))say(e,t,true)}
var capture={capture:true,passive:false};
function pinch(){paged.forEach(function(last,id){say(last,"cancel",true);say(last,"down",false);theirs.delete(id);ours.add(id)});paged.clear();seize()}
addEventListener("pointerdown",function(e){if(!on)return;var g=grabs(e.target);if(g==="page"&&(paged.size||seized.size)){pinch();g=false}if(g){theirs.add(e.pointerId);if(g==="page")paged.set(e.pointerId,e);say(e,"down",true,g==="page")}else{ours.add(e.pointerId);halt(e);say(e,"down",false)}},true);
addEventListener("pointermove",function(e){if(ours.has(e.pointerId)){halt(e);say(e,"move",false)}else if(theirs.has(e.pointerId)){if(paged.has(e.pointerId))paged.set(e.pointerId,e);say(e,"move",true)}},true);
addEventListener("pointerup",end,true);addEventListener("pointercancel",end,true);
addEventListener("touchstart",function(e){if(!on)return;var t=e.changedTouches[0],all=e.touches||e.changedTouches,i;if(!t)return;var g=grabs(t.target);
if(g==="page"&&all.length>1){for(i=0;i<all.length;i++)if(grabs(all[i].target)!=="page")return;for(i=0;i<all.length;i++)touches.add(all[i].identifier);halt(e);return}
if(g==="page")for(i=0;i<e.changedTouches.length;i++)scrolling.add(e.changedTouches[i].identifier);if(g)return;for(i=0;i<e.changedTouches.length;i++)touches.add(e.changedTouches[i].identifier);halt(e)},capture);
["touchmove","touchend","touchcancel"].forEach(function(n){addEventListener(n,function(e){var mine=false;for(var i=0;i<e.changedTouches.length;i++){var id=e.changedTouches[i].identifier;if(n!=="touchmove")scrolling.delete(id);if(touches.has(id)){mine=true;if(n!=="touchmove")touches.delete(id)}}if(mine)halt(e)},capture)});
["click","dblclick","contextmenu","gesturestart","gesturechange"].forEach(function(n){addEventListener(n,function(e){if(on)halt(e)},capture)});
addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||d.milagreCanvas!==1)return;
if(d.t==="seize"){if(on&&paged.delete(d.id)){e.stopImmediatePropagation();theirs.delete(d.id);ours.add(d.id);seized.add(d.id);seize()}return}if(d.t!=="comment")return;e.stopImmediatePropagation();on=d.on===true;
if(on&&!css.parentNode)(document.head||document.documentElement).appendChild(css);document.documentElement.classList.toggle("milagre-commenting",on)},true);
})()`;

/**
 * The phone's canvas page. The app drives it through `milagreCanvas.run(command)` (set, html, pins, focus, overview,
 * reveal, restore) and hears back through ReactNativeWebView: ready, view, press, pin, anchor, painted, play, at.
 *
 * Interactive designs share the web view's one process, which iOS kills when it grows too big. At most LIVE of them run:
 * the one in view, then the last ones used. The rest show the still picture each gave after its first run, and those
 * without one take turns, nearest the centre first. `at` reports where the canvas is, for `restore` after a reload.
 */
export const DESIGNS_CANVAS_SCRIPT = `(function(){
var port=document.getElementById("port"),world=document.getElementById("world"),marks=document.getElementById("marks");
var still=matchMedia("(prefers-reduced-motion: reduce)");
var GAP=80,EDGE=48,PAD=16,HOLD=450,DRAW_HOLD=300,LIVE=3,STILL_WAIT=8000,PAUSE=200;
var boards=new Map(),early=new Map(),fonts=new Map(),order=[],rows=[],W=1,H=1,pins=[],pinNodes=new Map(),areaNodes=new Map(),labels=[];
var x=0,y=0,s=1,pad={top:0,bottom:0},ink="#888",accent="#888",draft="#e8890c",current=null,mode="design",sent="",placed=false,commenting=false,playing=null,chosenId=null;
var flight=0,glide=0,points=new Map(),track=[],down=null,lastTap=null,hold=0,pinched=false,drawing=null,MIN=12,grabbed=new Map(),offsets=new Map(),uses=0,pause=0,lastAt="",restoring=null,viewed=null,portW=port.clientWidth,portH=port.clientHeight;
var POLICY=/^(?:\\s|<!--[\\s\\S]*?-->)*<!doctype[^>]*><meta http-equiv="Content-Security-Policy"[^>]*>/i;
var ROUTER='<script data-milagre-router>'+${JSON.stringify(DESIGN_FRAME_ROUTER)}+'<\\/script>';
var ring=document.createElement("div");ring.className="ring";marks.appendChild(ring);
var box=document.createElement("div");box.className="area mark";marks.appendChild(box);
var DRAW='<div class="draw" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path pathLength="100" d="M22 12C22 6.477 17.523 2 12 2C6.477 2 2 6.477 2 12C2 17.523 6.477 22 12 22C12.842 22 14 22.116 14 21C14 20.391 13.683 19.921 13.369 19.454C12.908 18.772 12.452 18.095 13 17C13.667 15.667 14.778 15.667 16.481 15.667C17.333 15.667 18.333 15.667 19.5 15.5C21.601 15.2 22 13.908 22 12Z"/><circle pathLength="100" cx="9.5" cy="8.5" r="1.5"/><circle pathLength="100" cx="16.5" cy="9.5" r="1.5"/><path pathLength="100" d="M7.25 15C7.25 15.138 7.138 15.25 7 15.25C6.862 15.25 6.75 15.138 6.75 15C6.75 14.862 6.862 14.75 7 14.75C7.138 14.75 7.25 14.862 7.25 15Z"/></svg></div>';
function post(m){var b=window.ReactNativeWebView;if(b&&b.postMessage)b.postMessage(JSON.stringify(m))}
function pw(){return port.clientWidth}
function room(){return Math.max(1,port.clientHeight-pad.top-pad.bottom)}
function unit(v){return Math.min(1,Math.max(0,v))}
function layout(next){
var seen=new Set(),width=0;rows=[];order=[];
next.forEach(function(row){var left=0,items=[];(Array.isArray(row.designs)?row.designs:[]).forEach(function(d){var id=String(d.id),b=boards.get(id);
if(!b){var el=document.createElement("div");el.className="board";el.innerHTML=DRAW;world.appendChild(el);b={id:id,el:el,frame:null,still:null,outdated:[],doc:""};boards.set(id,b)}
b.w=Math.max(1,+d.w||1);b.h=Math.max(1,+d.h||1);b.x=left;left+=b.w+GAP;items.push(b);order.push(b);seen.add(id)});
rows.push({group:row.group?String(row.group):"",items:items});width=Math.max(width,left-GAP)});
boards.forEach(function(b,id){if(!seen.has(id)){unmount(b);b.el.remove();boards.delete(id)}});
early.forEach(function(a,id){if(boards.has(id)){early.delete(id);setDoc(id,a[0],a[1],a[2])}});
W=Math.max(1,width);var gap=Math.max(160,44*W/Math.max(1,pw()-2*PAD)),top=0;
rows.forEach(function(row){var tall=0;row.y=top;row.items.forEach(function(b){b.y=top;tall=Math.max(tall,b.h);
b.el.style.left=b.x+"px";b.el.style.top=b.y+"px";b.el.style.width=b.w+"px";b.el.style.height=b.h+"px";
if(b.frame)measure(b,b.frame);if(b.still)measure(b,b.still)});top+=tall+gap});
H=Math.max(1,top-gap);
labels.forEach(function(l){l.el.remove()});labels=[];
rows.forEach(function(row){if(!row.group)return;var el=document.createElement("div");el.className="label";el.textContent=row.group;el.style.color=ink;marks.insertBefore(el,ring);labels.push({el:el,row:row})});
if(current&&!boards.has(current))current=null;markChosen()}
function setDoc(id,doc,font,run){var b=boards.get(id);if(!b){early.set(id,[doc,font,run]);return}
if(font){var at=doc.toLowerCase().indexOf("</head>");if(!fonts.has(font)||at<0)return;doc=doc.slice(0,at)+"<style>"+fonts.get(font)+"</style>"+doc.slice(at)}
var policy=run&&POLICY.exec(doc);if(policy)doc=doc.slice(0,policy[0].length)+ROUTER+doc.slice(policy[0].length);var changed=b.doc!==doc||b.run!==run;b.run=run;b.routed=!!policy;b.doc=doc;
if(changed){b.pictured=b.failed=false;if(b.frame)load(b);else if(!run)load(b)}tend()}
function measure(b,f){f.width=b.w;f.height=b.h;f.style.width=b.w+"px";f.style.height=b.h+"px"}
function framed(b,name){var f=document.createElement("iframe");f.className=name;f.setAttribute("referrerpolicy","no-referrer");f.setAttribute("tabindex","-1");measure(b,f);return f}
function load(b){var fresh=!b.frame,f=b.frame||framed(b,"design");f.setAttribute("sandbox",b.run?"allow-scripts":"");f.classList.remove("on");if(!b.still)b.el.classList.remove("ready");
clearTimeout(b.wait);b.settled=!b.run;b.used=++uses;if(b.run){b.failed=false;b.wait=setTimeout(function(){pictured(b,null)},STILL_WAIT)}
f.srcdoc=b.doc;if(!fresh)return;b.frame=f;f.addEventListener("load",function(){if(b.frame!==f)return;b.talk=null;drop(b);wake();
if(!b.still)show(b);if(b.run&&f.contentWindow)f.contentWindow.postMessage({milagreStill:1},"*")});b.el.appendChild(f)}
function show(b){if(!b.frame)return;b.frame.classList.add("on");b.el.classList.add("ready");post({t:"painted",id:b.id})}
function unmount(b){clearTimeout(b.wait);drop(b);if(!b.frame)return;b.frame.remove();b.frame=null;if(!b.still)b.el.classList.remove("ready")}
function pictured(b,html){if(!b.frame||b.settled)return;clearTimeout(b.wait);b.settled=true;
if(typeof html==="string"&&html&&html.length<=${DESIGN_STILL_LIMIT}){if(!b.pictured){var doc=b.doc,f=framed(b,"still");if(b.still)b.outdated.push(b.still);f.setAttribute("sandbox","");f.srcdoc=html;b.still=f;f.addEventListener("load",function(){if(b.still!==f)return;f.classList.add("on");b.el.classList.add("ready");b.pictured=b.doc===doc;clearOutdated(b);tend()});b.el.appendChild(f)}}
else if(!b.pictured){b.failed=true;clearOutdated(b);if(b.still){b.still.remove();b.still=null}}show(b);tend()}
function clearOutdated(b){b.outdated.splice(0).forEach(function(f){f.remove()})}
function running(){return order.filter(function(b){return b.run&&b.frame})}
function pinned(b){return b.id===playing||b.id===viewed}
function done(b){return !!(b.pictured||b.failed)}
function makeRoom(most,urgent){var on=running(),spare=on.filter(function(b){return !pinned(b)&&(urgent||done(b))}).sort(function(a,b){return done(b)-done(a)||a.used-b.used});while(on.length>most&&spare.length){var b=spare.shift();unmount(b);on.splice(on.indexOf(b),1)}return on.length<=most}
function moving(){return points.size>0||flight!==0||glide!==0}
function tend(){if(!placed)return;if(mode==="design")viewed=current;var b=boards.get(playing||(mode==="design"?current:null));if(b&&b.run&&b.doc){if(b.frame)b.used=++uses;else{makeRoom(LIVE-1,true);load(b)}}makeRoom(LIVE);if(moving()||(b&&!b.settled))return;
var cx=(pw()/2-x)/s,cy=(pad.top+room()/2-y)/s;function far(b){return Math.hypot(b.x+b.w/2-cx,b.y+b.h/2-cy)}
order.filter(function(b){return b.run&&b.doc&&!b.frame&&!b.pictured&&!b.failed}).sort(function(a,b){return far(a)-far(b)}).every(function(b){if(!makeRoom(LIVE-1))return false;load(b);return true})}
function report(){var b=boards.get(current);if(!placed||!b)return;var at={t:"at",id:b.id,x:(pw()/2-x)/s-b.x,y:(pad.top+room()/2-y)/s-b.y,s:s},key=JSON.stringify(at);if(key!==lastAt){lastAt=key;post(at)}}
function soon(){if(!pause)pause=setTimeout(function(){pause=0;report();if(moving())soon();else tend()},PAUSE)}
function restored(){var at=restoring,b=at&&boards.get(String(at.id));restoring=null;if(!b||![at.x,at.y,at.s].every(function(v){return typeof v==="number"&&isFinite(v)}))return false;
current=b.id;s=bounds(at.s);x=pw()/2-(b.x+at.x)*s;y=pad.top+room()/2-(b.y+at.y)*s;placed=true;return true}
function markChosen(){rows.forEach(function(row){row.items.forEach(function(b){b.el.classList.toggle("chosen",b.id===chosenId)})})}
function setPlay(id){var b=id&&boards.get(id);playing=b&&b.run&&b.doc?id:null;tend();wake();post({t:"play",id:playing})}
function live(b){return b.id===playing||(commenting&&b.routed===true&&mode==="design"&&b.id===current)}
function drop(b){offsets.forEach(function(o,id){if(id.indexOf(b.id+":")!==0)return;offsets.delete(id);grabbed.delete(id);if(points.delete(id)&&!points.size){down=null;drawing=null;clearTimeout(hold);box.style.display="none"}})}
function wake(){boards.forEach(function(b){if(!b.frame)return;var on=live(b),talk=on&&commenting;b.frame.style.pointerEvents=on?"auto":"none";if(b.talk!==talk&&b.frame.contentWindow){b.talk=talk;b.frame.contentWindow.postMessage({milagreCanvas:1,t:"comment",on:talk},"*")}})}
function tint(c){return "color-mix(in srgb,"+c+" 8%,transparent)"}
function setPins(next){pinNodes.forEach(function(el){el.remove()});pinNodes.clear();areaNodes.forEach(function(el){el.remove()});areaNodes.clear();pins=Array.isArray(next)?next:[];
pins.forEach(function(p){if(!(+p.w>0&&+p.h>0))return;var a=document.createElement("div"),line=String(p.line||accent);a.className="area";a.style.borderColor=line;a.style.borderStyle=p.solid?"solid":"dashed";a.style.background=p.tint?tint(line):"transparent";marks.insertBefore(a,box);areaNodes.set(String(p.k),a)});
pins.forEach(function(p){var el=document.createElement("div"),k=String(p.k);el.className="pin";el.setAttribute("data-k",k);el.setAttribute("role","button");el.setAttribute("aria-label",String(p.label||"Comment"));el.textContent=String(p.n);el.style.background=String(p.fill||accent);el.style.color=String(p.ink||"#fff");marks.appendChild(el);pinNodes.set(k,el)});place()}
function fitOf(b){return Math.max(.01,Math.min((pw()-2*PAD)/b.w,(room()-2*PAD)/b.h))}
function focusView(b){var f=fitOf(b);return {s:f,x:(pw()-b.w*f)/2-b.x*f,y:pad.top+(room()-b.h*f)/2-b.y*f}}
function overview(keep){var o=Math.max(.01,(pw()-2*PAD)/W),tall=H*o,v={s:o,x:(pw()-W*o)/2,y:pad.top+(room()>tall+2*PAD+24?(room()-tall)/2:PAD+24)};
if(keep&&tall>room()){var cy=(pad.top+room()/2-y)/s;v.y=Math.min(v.y,Math.max(pad.top+room()-PAD-tall,pad.top+room()/2-cy*o))}return v}
function closeView(b,z,wx,wy){var w=b.w*z,h=b.h*z,cy=pad.top+room()/2,v={s:z,x:pw()/2-wx*z,y:cy-wy*z};
v.x=w<=pw()?(pw()-w)/2-b.x*z:Math.min(-b.x*z,Math.max(pw()-(b.x+b.w)*z,v.x));
v.y=h<=room()?pad.top+(room()-h)/2-b.y*z:Math.min(pad.top-b.y*z,Math.max(pad.top+room()-(b.y+b.h)*z,v.y));return v}
function zoomView(next,px,py){return {s:next,x:px-(px-x)*next/s,y:py-(py-y)*next/s}}
function bounds(v){var lo=overview().s*.6,hi=4;order.forEach(function(b){hi=Math.max(hi,fitOf(b)*2)});return Math.min(hi,Math.max(lo,v))}
function boardAt(px,py){for(var i=order.length-1;i>=0;i--){var b=order[i],l=x+b.x*s,t=y+b.y*s;if(px>=l&&py>=t&&px<=l+b.w*s&&py<=t+b.h*s)return b}return null}
function nearest(px,py){var best=null,far=Infinity;order.forEach(function(b){var l=x+b.x*s,t=y+b.y*s,r=l+b.w*s,d=t+b.h*s,dx=px<l?l-px:px>r?px-r:0,dy=py<t?t-py:py>d?py-d:0;if(dx*dx+dy*dy<far){far=dx*dx+dy*dy;best=b}});return best}
function rowOf(b){for(var i=0;i<rows.length;i++)if(rows[i].items.indexOf(b)>=0)return rows[i];return null}
function judge(){var b=nearest(pw()/2,pad.top+room()/2);if(!b)return;var next=s>=fitOf(b)*.7?"design":"canvas";if(next==="design"||!current)current=b.id;
var key=next+"|"+current;if(key!==sent){sent=key;mode=next;post({t:"view",mode:mode,id:current});wake()}if(playing&&(mode!=="design"||current!==playing))setPlay(null)}
function place(){var canvas=mode==="canvas";
labels.forEach(function(l){var first=l.row.items[0];l.el.style.transform="translate("+(x+(first?first.x:0)*s)+"px,"+(y+l.row.y*s-24)+"px)";l.el.style.opacity=canvas?"1":"0";l.el.style.visibility=canvas?"visible":"hidden"});
var b=boards.get(current);if(b&&canvas){ring.style.display="block";ring.style.borderColor=accent;ring.style.transform="translate("+(x+b.x*s-4)+"px,"+(y+b.y*s-4)+"px)";ring.style.width=(b.w*s+8)+"px";ring.style.height=(b.h*s+8)+"px"}else ring.style.display="none";
pins.forEach(function(p){var at=boards.get(String(p.id)),el=pinNodes.get(String(p.k)),a=areaNodes.get(String(p.k));if(!el)return;if(!at){el.style.display="none";if(a)a.style.display="none";return}
var px=x+(at.x+unit(+p.x)*at.w)*s,py=y+(at.y+unit(+p.y)*at.h)*s;if(a){a.style.display="block";a.style.transform="translate("+px+"px,"+py+"px)";a.style.width=Math.min(1,+p.w)*at.w*s+"px";a.style.height=Math.min(1,+p.h)*at.h*s+"px"}
if(p.hide){el.style.display="none";return}el.style.display="flex";el.style.transform="translate("+px+"px,"+py+"px)"})}
function spanOf(d,px,py){var b=d.b,l=x+b.x*s,t=y+b.y*s,r=l+b.w*s,u=t+b.h*s,cx=Math.min(r,Math.max(l,px)),cy=Math.min(u,Math.max(t,py));return {l:Math.min(d.x,cx),t:Math.min(d.y,cy),w:Math.abs(cx-d.x),h:Math.abs(cy-d.y)}}
function sketch(px,py){var r=spanOf(drawing,px,py);box.style.display="block";box.style.borderColor=draft;box.style.background=tint(draft);box.style.transform="translate("+r.l+"px,"+r.t+"px)";box.style.width=r.w+"px";box.style.height=r.h+"px"}
function pressAt(b,px,py){return {t:"press",id:b.id,x:unit((px-x-b.x*s)/(b.w*s)),y:unit((py-y-b.y*s)/(b.h*s))}}
function marked(px,py){var d=drawing,b=d.b,r=spanOf(d,px,py);drawing=null;box.style.display="none";if(r.w<MIN||r.h<MIN)return false;lastTap=null;
post({t:"press",id:b.id,x:unit((r.l-x-b.x*s)/(b.w*s)),y:unit((r.t-y-b.y*s)/(b.h*s)),w:unit(r.w/(b.w*s)),h:unit(r.h/(b.h*s))});return true}
function paint(){var w=pw(),h=port.clientHeight;x=Math.min(w-EDGE,Math.max(EDGE-W*s,x));y=Math.min(h-EDGE,Math.max(EDGE-H*s,y));world.style.transform="translate("+x+"px,"+y+"px) scale("+s+")";judge();place();soon()}
function stop(){cancelAnimationFrame(flight);cancelAnimationFrame(glide);flight=glide=0}
function fly(v,done){stop();if(still.matches){x=v.x;y=v.y;s=v.s;paint();if(done)done();return}
var cx=pw()/2,cy=pad.top+room()/2,a={x:(cx-x)/s,y:(cy-y)/s,s:s},z={x:(cx-v.x)/v.s,y:(cy-v.y)/v.s,s:v.s},t0=performance.now();
function frame(now){var k=Math.min(1,(now-t0)/360),e=1-Math.pow(1-k,3);s=a.s*Math.pow(z.s/a.s,e);x=cx-(a.x+(z.x-a.x)*e)*s;y=cy-(a.y+(z.y-a.y)*e)*s;paint();if(k<1)flight=requestAnimationFrame(frame);else{flight=0;if(done)done()}}
flight=requestAnimationFrame(frame)}
function velocity(at){var a=track[0],b=track[track.length-1];if(!a||b.t<=a.t||at-b.t>60)return null;return {x:(b.x-a.x)/(b.t-a.t),y:(b.y-a.y)/(b.t-a.t)}}
function fling(at){var v=velocity(at);if(still.matches||!v||Math.hypot(v.x,v.y)<.2)return;var vx=v.x,vy=v.y,prev=performance.now();
function step(now){var dt=Math.min(now-prev,32),k=Math.pow(.996,dt);prev=now;x+=vx*dt;y+=vy*dt;vx*=k;vy*=k;paint();glide=Math.hypot(vx,vy)>.03?requestAnimationFrame(step):0}glide=requestAnimationFrame(step)}
function settle(at){var b=nearest(pw()/2,pad.top+room()/2);
if(b&&mode==="design"&&s<=fitOf(b)*1.15){var v=velocity(at),row=rowOf(b);if(v&&Math.abs(v.x)>.3&&Math.abs(v.x)>Math.abs(v.y)&&row){var i=row.items.indexOf(b),n=row.items[i+(v.x<0?1:-1)];if(n&&!pinched)b=n}current=b.id;fly(focusView(b));return}
if(mode==="canvas"&&pinched){fly(overview(true));return}
fling(at)}
function tapAt(px,py,at){var hit=document.elementFromPoint(px,py),pin=hit&&hit.closest?hit.closest(".pin"):null;
if(pin){var r=pin.getBoundingClientRect();lastTap=null;post({t:"pin",k:pin.getAttribute("data-k"),sx:r.left,sy:r.top});return}
var b=boardAt(px,py);
if(commenting&&b){lastTap=null;post(pressAt(b,px,py));return}
if(mode==="canvas"){lastTap=null;if(b){current=b.id;var v=focusView(b);if(v.s<s*1.3)v=closeView(b,bounds(Math.max(v.s,Math.min((room()-2*PAD)/b.h,s*3))),(px-x)/s,(py-y)/s);fly(v)}return}
if(lastTap&&at-lastTap.t<300&&Math.hypot(px-lastTap.x,py-lastTap.y)<40){lastTap=null;b=b||boards.get(current);if(!b)return;var f=fitOf(b);fly(Math.abs(s/f-1)>.05?focusView(b):zoomView(bounds(Math.max(1,f*2)),px,py));return}
lastTap={x:px,y:py,t:at}}
function held(){var d=down;if(!d||d.far||points.size!==1)return;var b=boardAt(d.x,d.y);if(!b)return;d.held=true;if(commenting){drawing={b:b,x:d.x,y:d.y};post({t:"hold"})}else post(pressAt(b,d.x,d.y))}
function press(e){if(points.size>=2)return false;stop();points.set(e.pointerId,{x:e.clientX,y:e.clientY});track=[];clearTimeout(hold);
if(points.size===1){pinched=false;drawing=null;down={x:e.clientX,y:e.clientY,t:e.timeStamp,far:false,held:false};hold=setTimeout(held,commenting?DRAW_HOLD:HOLD)}
else{down=null;pinched=true;drawing=null;box.style.display="none"}return true}
port.addEventListener("pointerdown",function(e){if(press(e))port.setPointerCapture(e.pointerId)});
function drag(e){var old=points.get(e.pointerId);if(!old)return;
if(points.size===1){if(down&&down.held){if(drawing)sketch(e.clientX,e.clientY);points.set(e.pointerId,{x:e.clientX,y:e.clientY});return}x+=e.clientX-old.x;y+=e.clientY-old.y;track.push({x:e.clientX,y:e.clientY,t:e.timeStamp});if(track.length>5)track.shift()}
else{var other=null;points.forEach(function(p,id){if(id!==e.pointerId)other=p});var before=Math.hypot(old.x-other.x,old.y-other.y),after=Math.hypot(e.clientX-other.x,e.clientY-other.y);if(before>0){var v=zoomView(bounds(s*after/before),(old.x+other.x)/2,(old.y+other.y)/2);x=v.x;y=v.y;s=v.s}x+=(e.clientX-old.x)/2;y+=(e.clientY-old.y)/2}
if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>10){down.far=true;clearTimeout(hold)}points.set(e.pointerId,{x:e.clientX,y:e.clientY});paint()}
port.addEventListener("pointermove",drag);
function up(e){if(!points.delete(e.pointerId))return;clearTimeout(hold);if(points.size){track=[];return}
var d=down;down=null;if(d&&d.held){if(drawing){var hb=drawing.b;if(!marked(e.clientX,e.clientY)&&e.type==="pointerup")post(pressAt(hb,d.x,d.y))}return}
if(e.type==="pointerup"&&d&&!d.far&&e.timeStamp-d.t<300){tapAt(e.clientX,e.clientY,e.timeStamp);return}
settle(e.timeStamp)}
port.addEventListener("pointerup",up);port.addEventListener("pointercancel",up);port.addEventListener("lostpointercapture",up);
addEventListener("message",function(e){var d=e.data,b=null;if(!d||(d.milagreStill!==1&&(d.milagreCanvas!==1||typeof d.id!=="number")))return;boards.forEach(function(v){if(v.frame&&v.frame.contentWindow===e.source)b=v});if(!b)return;if(d.milagreStill===1){if(b.run)pictured(b,d.html);return}
function n(v){return typeof v==="number"&&isFinite(v)?v:null}var id=b.id+":"+d.id;if(d.t==="down"?!commenting||!live(b):!offsets.has(id))return;var fx=n(d.x),fy=n(d.y),sx=n(d.sx),sy=n(d.sy),at=n(d.at);if(fx===null||fy===null||sx===null||sy===null||at===null)return;
if(d.t==="down")offsets.set(id,{x:x+(b.x+fx)*s-sx,y:y+(b.y+fy)*s-sy});var o=offsets.get(id);if(!o)return;if(d.t!=="down"&&d.t!=="move")offsets.delete(id);
var ev={pointerId:id,clientX:sx+o.x,clientY:sy+o.y,timeStamp:at-performance.timeOrigin,type:d.t==="up"?"pointerup":"pointercancel"};
if(d.live===true&&!points.has(id)){var g=grabbed.get(id);if(d.t==="down"){stop();g={x:ev.clientX,y:ev.clientY,at:ev.timeStamp,far:false};grabbed.set(id,g);if(d.page===true)setTimeout(function(){if(grabbed.get(id)!==g||grabbed.size!==1||g.far||points.size||!commenting||!b.frame||!b.frame.contentWindow)return;grabbed.delete(id);press({pointerId:id,clientX:g.x,clientY:g.y,timeStamp:g.at});clearTimeout(hold);held();b.frame.contentWindow.postMessage({milagreCanvas:1,t:"seize",id:d.id},"*")},DRAW_HOLD)}else if(g&&d.t==="move"){if(Math.hypot(ev.clientX-g.x,ev.clientY-g.y)>10)g.far=true}else if(g){grabbed.delete(id);if(d.t==="up"&&!g.far&&!points.size)tapAt(ev.clientX,ev.clientY,ev.timeStamp)}return}
if(d.t==="down")press(ev);else if(d.t==="move")drag(ev);else up(ev)});
document.addEventListener("gesturestart",function(e){e.preventDefault()});
new ResizeObserver(function(){var w=port.clientWidth,h=port.clientHeight;if(!placed||(w===portW&&h===portH))return;portW=w;portH=h;stop();track=[];var b=boards.get(current),v=mode==="design"&&b?focusView(b):overview();x=v.x;y=v.y;s=v.s;paint()}).observe(port);
window.milagreCanvas={run:function(c){if(!c||typeof c!=="object")return;
if(c.t==="set"){if(c.ink)ink=String(c.ink);if(c.accent)accent=String(c.accent);if(c.draft)draft=String(c.draft);if(c.pad)pad={top:+c.pad.top||0,bottom:+c.pad.bottom||0};var was=boards.get(current),wx=was&&was.x,wy=was&&was.y;layout(Array.isArray(c.rows)?c.rows:[]);if(was&&boards.get(current)===was){x-=(was.x-wx)*s;y-=(was.y-wy)*s}if(Array.isArray(c.pins))setPins(c.pins);
var b=boards.get(String(c.focus||""))||boards.get(current)||order[0];if(!placed&&restored()){}else if(b&&(!placed||!boards.has(current))){current=b.id;if(c.overview&&!placed)mode="canvas";var v=mode==="canvas"?overview():focusView(b);x=v.x;y=v.y;s=v.s;placed=true}paint();tend()}
else if(c.t==="restore")restoring=c.at||null;
else if(c.t==="fonts"){if(typeof c.key==="string"&&typeof c.css==="string"&&c.css)fonts.set(c.key,c.css)}
else if(c.t==="html")setDoc(String(c.id),String(c.doc||""),c.font,c.run===true);
else if(c.t==="play")setPlay(c.id==null?null:String(c.id));
else if(c.t==="chosen"){chosenId=c.id==null?null:String(c.id);if(typeof c.ink==="string")world.style.setProperty("--chosen",c.ink);markChosen()}
else if(c.t==="pins")setPins(c.pins);
else if(c.t==="comment"){commenting=!!c.on;if(commenting&&playing)setPlay(null);wake()}
else if(c.t==="focus"){var f=boards.get(String(c.id));if(f){current=f.id;fly(focusView(f))}}
else if(c.t==="overview")fly(overview());
else if(c.t==="reveal"){var r=boards.get(String(c.id));if(!r)return;var rx=unit(+c.x),ry=unit(+c.y),px=x+(r.x+rx*r.w)*s,py=y+(r.y+ry*r.h)*s,tx=Math.min(Math.max(px,PAD),pw()-280),ty=pad.top+Math.max(PAD,room()*.14);
fly({s:s,x:x+tx-px,y:y+ty-py},function(){var rh=unit(+c.h||0);post({t:"anchor",sx:x+(r.x+rx*r.w)*s,sy:y+(r.y+ry*r.h)*s,sb:rh?y+(r.y+(ry+rh)*r.h)*s:null})})}}};
post({t:"ready"})})()`;
const CANVAS_BACKGROUND = /^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s/]+\))$/i;

/** The page for DESIGNS_CANVAS_SCRIPT, empty until the app sends the designs; designs reach their frames as srcdoc. */
export function designsCanvasShell(background = "#f2f2f2") {
  const color = CANVAS_BACKGROUND.test(background) ? background : "#f2f2f2";
  const policy = `${DESIGN_CODE_CSP}; frame-src 'none'`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>html,body{margin:0;height:100%;overflow:hidden;background:${color}}#port{position:fixed;inset:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}#world{position:absolute;left:0;top:0;transform-origin:0 0}.board{position:absolute;background:#fff;box-shadow:0 2px 16px rgba(0,0,0,.18);overflow:hidden;transition:opacity .2s}.board.chosen{outline:2px solid var(--chosen,#fff);outline-offset:3px}iframe{position:absolute;left:0;top:0;border:0;pointer-events:none;opacity:0;transition:opacity .25s}iframe.design{z-index:1}iframe.on{opacity:1}.draw{position:absolute;inset:0;pointer-events:none;display:flex;align-items:center;justify-content:center;color:#c4c7cf;transition:opacity .2s}.board.ready .draw{opacity:0}.board.ready .draw *{animation:none;stroke-dashoffset:0}.draw svg{width:18%;min-width:28px;max-width:96px}.draw *{stroke-dasharray:100;stroke-dashoffset:100;animation:draw 1.8s ease-in-out infinite}@keyframes draw{0%{stroke-dashoffset:100;opacity:1}55%{stroke-dashoffset:0;opacity:1}85%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}}@media (prefers-reduced-motion:reduce){.draw *{animation:none;stroke-dashoffset:0}iframe{transition:none}}#marks{position:absolute;inset:0;pointer-events:none}#marks>*{position:absolute;left:0;top:0}.label{font:500 13px/16px -apple-system,system-ui,sans-serif;white-space:nowrap;transition:opacity .2s}.ring{display:none;box-sizing:border-box;border:2px solid;border-radius:12px}.area{display:none;box-sizing:border-box;border:1.5px dashed;border-radius:6px}.pin{pointer-events:auto;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:0 12px 12px 12px;font:700 11px -apple-system,system-ui,sans-serif;box-shadow:0 0 0 1.5px #fff,0 1px 3px rgba(0,0,0,.3)}</style></head><body><main id="port" aria-label="Paradise. Pinch to zoom, drag to pan, double-tap to fit, enable comments, then tap a design to pin a comment or drag to mark an area."><div id="world"></div><div id="marks"></div></main><script>${DESIGNS_CANVAS_SCRIPT}</script></body></html>`;
}
