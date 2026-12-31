// One closed Shadow DOM for all in-page views, in Chrome's isolated world.
globalThis.snapAskMount = function mountSidebar({html,css,fonts}, image) {
  const existing = globalThis.snapAskPanel;
  if (existing?.host.isConnected) return existing.resume(image);
  existing?.destroy();
  const lifetime = new AbortController();
  const faces = fonts.map(({family,style,weight,data})=>{
    const bytes = Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    const face = new FontFace(family,bytes,{style,weight});
    document.fonts.add(face);
    return face;
  });
  const dock = globalThis.snapAskDock;
  const host = document.createElement("div");
  host.setAttribute("data-snapask-sidebar","");
  host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;" +
    "overflow:hidden!important;box-shadow:0 8px 38px #09293124,0 0 0 1px #1026421f!important;";
  const set = (name,value) => host.style.setProperty(name,value,"important");
  const root = host.attachShadow({mode:"closed"});
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  const template = document.createElement("template");
  template.innerHTML = html;
  root.append(template.content);
  const $ = id => root.getElementById(id);
  const aside = root.querySelector("aside");
  let mode = image ? "edit" : "normal";
  let chat;
  let floating = false;
  let width = 426;
  let x = innerWidth - 446, y = 20;
  function showDock(show) {
    if (!dock) return;
    dock.host.style.removeProperty("visibility");
    dock.host.style.setProperty("display",show ? "block" : "none","important");
  }
  function layout(next) {
    if (next === "close") return destroy();
    if (typeof next === "string") mode = next;
    const expanded = mode !== "normal";
    const wide = mode === "edit";
    const maxWidth = Math.min(innerWidth,820);
    const w = wide ? innerWidth : floating ? Math.min(innerWidth-16,426) : Math.min(maxWidth,width);
    const h = !wide && floating ? Math.min(innerHeight-16,700) : innerHeight;
    const detached = floating && !wide;
    const left = detached ? Math.max(8,Math.min(innerWidth-w-8,x)) : innerWidth-w;
    const top = detached ? Math.max(8,Math.min(innerHeight-h-8,y)) : 0;
    aside.classList.toggle("expanded",expanded);
    aside.classList.toggle("floating",floating);
    $("resize").setAttribute("aria-valuenow",String(w));
    $("resize").setAttribute("aria-valuemin",String(Math.min(340,maxWidth)));
    $("resize").setAttribute("aria-valuemax",String(maxWidth));
    $("dock").title = floating ? "停靠到右侧" : "切换为浮窗";
    $("dock").setAttribute("aria-label",$("dock").title);
    $("dock").setAttribute("aria-pressed",String(floating));
    $("handle").title = floating ? "拖动浮窗" : "SnapAsk";
    set("width",w+"px");
    set("height",h+"px");
    set("left",left+"px");
    set("top",top+"px");
    set("border-radius",detached ? "18px" : "0");
  }
  function destroy() {
    if (lifetime.signal.aborted) return;
    clearTimeout(panel.timer);
    lifetime.abort();
    for (const face of faces) document.fonts.delete(face);
    host.remove();
    showDock(true);
    delete globalThis.snapAskPanel;
  }
  function resume(image) {
    showDock(false);
    host.style.removeProperty("visibility");
    set("display","block");
    layout();
    if (image) chat.resume(image);
  }
  const panel = {host,destroy,resume};
  $("close").onclick = destroy;
  $("minimize").onclick = () => {
    if (!dock) return destroy();
    set("display","none");
    showDock(true);
  };
  $("dock").onclick = () => { floating = !floating; layout(); };
  const resize = $("resize");
  function changeWidth(next) {
    width = Math.max(340,Math.min(innerWidth,820,next));
    layout();
  }
  resize.ondblclick = () => changeWidth(426);
  resize.onkeydown = e => {
    if (!["ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    changeWidth(host.offsetWidth + (e.key==="ArrowLeft" ? 16 : -16));
  };
  resize.onpointerdown = e => { if (e.button === 0) resize.setPointerCapture(e.pointerId); };
  resize.onpointermove = e => {
    if (resize.hasPointerCapture(e.pointerId)) changeWidth(innerWidth-e.clientX);
  };
  const handle = $("handle");
  let offsetX,offsetY;
  handle.onpointerdown = e => {
    if (!floating || e.button!==0) return;
    const rect = host.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    x = e.clientX-offsetX;
    y = e.clientY-offsetY;
    layout();
  };
  globalThis.snapAskPanel = panel;
  showDock(false);
  layout();
  window.addEventListener("resize",layout,{signal:lifetime.signal});
  window.addEventListener("pagehide",destroy,{signal:lifetime.signal});
  document.documentElement.append(host);
  try {
    chat = globalThis.snapAskChat({root,$,layout,signal:lifetime.signal,image});
  } catch (error) {
    destroy();
    throw error;
  }
};
