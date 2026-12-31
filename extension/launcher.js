// A lightweight dock only. Load the embedded controls on the first real click.
(() => {
  if (globalThis.snapAskDock?.host.isConnected || !document.documentElement) return;
  const host = document.createElement("div");
  host.setAttribute("data-snapask-dock","");
  host.style.cssText = "all:initial!important;position:fixed!important;right:0!important;z-index:2147483647!important;width:46px!important;height:44px!important;";
  const root = host.attachShadow({mode:"closed"});
  const button = document.createElement("button");
  button.title = "SnapAsk · 打开对话，拖动调整高度";
  button.setAttribute("aria-label","打开 SnapAsk 对话");
  button.style.cssText = "display:grid;place-items:center;width:46px;height:44px;border-radius:24px 0 0 24px;border:1px solid #12342b12;border-right:0;background:#fffffff2;box-shadow:0 3px 14px #183e3c2b;cursor:pointer;padding:5px 7px 5px 5px;touch-action:none;user-select:none";
  const icon = document.createElement("span");
  icon.style.cssText = "display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#00796b";
  const mark = document.createElement("span");
  mark.style.cssText = "width:13px;height:13px;border:2px dashed white;border-radius:5px;transform:rotate(45deg)";
  icon.append(mark);
  button.append(icon);
  root.append(button);
  let ratio = 0.56, start, moved = false;
  function place() {
    host.style.setProperty("top",Math.max(4,Math.min(innerHeight-48,ratio*innerHeight-22))+"px","important");
  }
  button.onpointerdown = e => {
    if (e.button !== 0) return;
    start = e.clientY;
    moved = false;
    button.setPointerCapture(e.pointerId);
  };
  button.onpointermove = e => {
    if (!button.hasPointerCapture(e.pointerId)) return;
    if (Math.abs(start-e.clientY)>4) moved = true;
    if (moved) { ratio = e.clientY/innerHeight; place(); }
  };
  button.onclick = async e => {
    if (!e.isTrusted || (e.detail && moved)) return;
    if (!chrome.runtime?.id) { button.title = "刷新网页以重新启用 SnapAsk"; return; }
    const result = await chrome.runtime.sendMessage({type:"open"}).catch(()=>null);
    if (!result?.value) button.title = "请刷新网页或点击扩展图标";
  };
  button.onmouseenter = () => { icon.style.background = "#005d54"; };
  button.onmouseleave = () => { icon.style.background = "#00796b"; };
  globalThis.snapAskDock = {host};
  if (globalThis.snapAskPanel) host.style.setProperty("display","none","important");
  place();
  addEventListener("resize",place);
  document.documentElement.append(host);
})();
