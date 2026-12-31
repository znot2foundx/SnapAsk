import { settings, credential, resolveModel } from "./profiles.js";
import { askAI } from "./api.js";
import * as db from "./history.js";

chrome.storage.local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"});
const busy = new Set();
const title = "SnapAsk · 框选截图";
const scripts = ["vendor/markdown-it/markdown-it.umd.min.js", "vendor/katex/katex.min.js",
  "render.js", "editor.js", "panel.js", "sidebar.js"];
async function asset(file) {
  const response = await fetch(chrome.runtime.getURL(file));
  if (!response.ok) throw new Error("Missing extension resource");
  return response;
}
let resources;
async function panelAssets() {
  const [html,css,panelCss,math] = await Promise.all([
    "sidebar.html","sidebar.css","panel.css","vendor/katex/katex.min.css"
  ].map(async file => (await asset(file)).text()));
  // Use packaged font bytes, without exposing extension URLs to the website.
  const fonts = await Promise.all([...math.matchAll(/@font-face\{([^}]+)\}/g)].map(async ([,face])=>{
    const filename = face.match(/url\((fonts\/[\w-]+\.woff2)\)/)[1];
    const bytes = new Uint8Array(await (await asset("vendor/katex/"+filename)).arrayBuffer());
    return {family:"SnapAsk_"+face.match(/font-family:([^;]+)/)[1],
      style:face.match(/font-style:([^;]+)/)[1],weight:face.match(/font-weight:([^;]+)/)[1],
      data:btoa(String.fromCharCode(...bytes))};
  }));
  return {html,fonts,css:[css,panelCss,math.replace(/@font-face\{[^}]+\}/g,"")
    .replaceAll("KaTeX_","SnapAsk_KaTeX_")].join("\n")};
}

function fromPage(sender) {
  return sender.id === chrome.runtime.id && sender.frameId === 0 && sender.tab?.id &&
    /^https?:\/\//i.test(sender.url);
}
async function handle(msg, tab) {
  switch (msg.type) {
    case "open":
    case "capture": return tab.active && capture(tab,msg.type==="capture");
    case "options": return chrome.runtime.openOptionsPage();
    case "settings": {
      const {profiles,selected,remember} = await settings();
      const models = await Promise.all(profiles.map(async p=>({
        id:p.id, name:p.name, base:p.base, models:p.models, configured:!!await credential(p)
      })));
      const shortcut = (await chrome.commands.getAll()).find(c=>c.name==="_execute_action")?.shortcut;
      return {profiles:models,selected,remember,shortcut};
    }
    case "select":
      if (resolveModel((await settings()).profiles,msg.value)) await chrome.storage.local.set({selected:msg.value});
      return;
    case "remember": return chrome.storage.local.set({remember:!!msg.value});
    case "list": return db.list();
    case "images": return db.imageFor(msg.id);
    case "erase":
      if (msg.id===null || (typeof msg.id==="string" && msg.id)) return db.erase(msg.id);
      throw new Error("Missing history id");
    case "save":
      if ((await settings()).remember) return db.save(msg.id,msg.turns,msg.model,msg.base);
      return;
    default: throw new Error("Unknown request");
  }
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if (!fromPage(sender)) return;
  handle(msg,sender.tab).then(value=>respond({ok:true,value}),()=>respond({ok:false}));
  return true;
});

// Notify open views of changes without forwarding any storage values.
chrome.storage.onChanged.addListener(async (changes,area)=>{
  if (area!=="local") return;
  const changed = !!changes.profiles || Object.keys(changes).some(key=>key.startsWith("auth:"));
  if (!changed && !changes.selected && !changes.remember) return;
  const tabs = await chrome.tabs.query({url:["http://*/*","https://*/*"]});
  for (const tab of tabs) chrome.tabs.sendMessage(tab.id,{
    type:"settingsChanged",changed,selection:!!changes.selected
  },{frameId:0}).catch(()=>{});
});

// One cancellable stream per request. Resolve both endpoint and credentials here.
chrome.runtime.onConnect.addListener(port=>{
  if (port.name!=="snapask-chat" || !fromPage(port.sender)) return port.disconnect();
  const controller = new AbortController();
  port.onDisconnect.addListener(()=>controller.abort());
  let started = false;
  port.onMessage.addListener(async msg=>{
    if (started || msg.type!=="ask") return;
    started = true;
    try {
      const config = resolveModel((await settings()).profiles,msg.selected);
      if (!config || config.base!==msg.base) throw new Error("服务配置已更新，请重新选择模型。");
      const key = await credential(config);
      if (!key) throw new Error("请先配置所选服务的 API Key。");
      controller.signal.throwIfAborted();
      let offset = 0;
      const answer = await askAI({...config,key},msg.images,msg.history,msg.question,controller.signal,text=>{
        port.postMessage({delta:text.slice(offset)});
        offset = text.length;
      });
      port.postMessage({answer});
    } catch (e) {
      if (controller.signal.aborted) return;
      const error = e instanceof SyntaxError ? "接口返回格式异常，请核对接口类型。" :
        e instanceof TypeError ? "连接失败，请检查网络和服务地址。" : e.message;
      port.postMessage({error});
    }
  });
});

chrome.action.onClicked.addListener(tab => capture(tab));
async function capture(tab, withImage=true) {
  const tabId = tab.id;
  if (!tabId || busy.has(tabId)) return false;
  busy.add(tabId);
  let target;
  try {
    if (!/^https?:\/\//i.test(tab.url)) throw new Error("unsupported page");
    const [top] = await chrome.scripting.executeScript({
      target: { tabId },
      args:[withImage],
      func: takeShot => {
        const mounted = globalThis.snapAskPanel?.host.isConnected === true;
        if (!takeShot) return mounted;
        const panel = globalThis.snapAskPanel;
        const dock = globalThis.snapAskDock;
        if (!mounted && !dock) return false;
        const hide = entry => {
          if (!entry) return;
          entry.host.style.setProperty("visibility","hidden","important");
          clearTimeout(entry.timer);
          entry.timer = setTimeout(()=>entry.host.style.removeProperty("visibility"),2500);
        };
        hide(panel);
        hide(dock);
        // Allow a paint before capturing again. Don't trap a hidden panel on tab switch.
        return new Promise(resolve => {
          setTimeout(() => resolve(mounted), 180);
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(mounted)));
        });
      }
    });
    target = { tabId, documentIds: [top.documentId] };
    const checkActive = async () => {
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      if (active?.id !== tabId) throw new Error("tab changed");
    };
    await checkActive();
    const image = withImage ? await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 92 }) : null;
    await checkActive();
    if (top.result) {
      await chrome.scripting.executeScript({
        target, func: image => globalThis.snapAskPanel.resume(image), args:[image]
      });
    } else {
      const assets = await (resources ||= panelAssets().catch(e=>{ resources = null; throw e; }));
      await chrome.scripting.executeScript({target, files:scripts});
      await chrome.scripting.executeScript({
        target, func:(assets,image)=>globalThis.snapAskMount(assets,image), args:[assets,image]
      });
    }
    await chrome.action.setBadgeText({ tabId, text: "" });
    await chrome.action.setTitle({ tabId, title });
    return true;
  } catch {
    if (target) {
      await chrome.scripting.executeScript({
        target, func: () => {
          globalThis.snapAskPanel?.host.style.removeProperty("visibility");
          globalThis.snapAskDock?.host.style.removeProperty("visibility");
        }
      }).catch(() => {});
    }
    await chrome.action.setBadgeText({ tabId, text: "!" }).catch(() => {});
    await chrome.action.setTitle({ tabId, title: "截图失败，请在普通网页停留一秒后重试" }).catch(() => {});
    return false;
  } finally {
    busy.delete(tabId);
  }
}
