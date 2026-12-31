// The content script owns interaction and rendering. All authenticated work stays in the worker.
globalThis.snapAskChat = function chat({root,$,layout,signal,image}) {
  const render = globalThis.snapAskRender;
  const notice = text => $("notice").textContent = text;
  const draft = (text,focus=false) => {
    $("question").value = text;
    if (focus) $("question").focus({preventScroll:true});
  };
  const placeholder = text => $("question").placeholder = text;
  let selected = "";
  let profile, controller, threadId, lastBase, turns = [], models = new Map();
  let drafts = [], editing = -1;
  let rows = [], fromEditor = false, pendingDelete, revision = 0;
  const showEditor = globalThis.snapAskEditor($,layout,addImage,openHistory,signal,notice);

  async function rpc(type,fields={}) {
    const result = await chrome.runtime.sendMessage({type,...fields});
    if (!result?.ok) throw new Error("扩展后台暂时无法处理请求。");
    return result.value;
  }
  function ask(config,images,history,question,abort,onDelta) {
    return new Promise((resolve,reject)=>{
      const port = chrome.runtime.connect({name:"snapask-chat"});
      const ping = setInterval(()=>port.postMessage({type:"ping"}),20000);
      let text = "";
      function finish(error,result) {
        clearInterval(ping);
        abort.removeEventListener("abort",cancel);
        port.disconnect();
        if (error) reject(error);
        else resolve(result);
      }
      function cancel() { finish(new Error("请求已取消。")); }
      abort.addEventListener("abort",cancel,{once:true});
      port.onDisconnect.addListener(()=>{
        void chrome.runtime.lastError;
        finish(new Error("扩展后台连接已断开，请重试。"));
      });
      port.onMessage.addListener(msg=>{
        if (msg.error) return finish(new Error(msg.error));
        if (msg.answer) return finish(null,msg.answer);
        if (msg.delta) { text += msg.delta; onDelta(text); }
      });
      try {
        port.postMessage({type:"ask",selected:config.value,base:config.base,images,history:history.slice(-12),question});
      } catch { finish(new Error("无法发送，请减少截图数量或刷新网页。")); }
    });
  }

  async function reloadProfiles(useDefault=false) {
    const version = ++revision;
    try {
      const state = await rpc("settings");
      if (signal.aborted || version!==revision) return;
      $("remember").checked = state.remember;
      $("startShot").querySelector("kbd").textContent = state.shortcut || "未绑定";
      $("capture").title = "添加截图 " + (state.shortcut || "");
      models.clear();
      $("models").replaceChildren();
      for (const p of state.profiles) {
        const group = document.createElement("optgroup");
        group.label = p.name+" · "+new URL(p.base).host;
        for (const model of p.models) {
          const value = JSON.stringify([p.id,model]);
          models.set(value,{...p,model,value});
          group.append(new Option(p.name+" · "+model,value));
        }
        $("models").append(group);
      }
      select(useDefault || !models.has(selected) ? state.selected : selected);
    } catch {
      notice("无法读取设置，请刷新网页后重试。");
    }
  }
  function select(value) {
    selected = value || "";
    profile = models.get(selected);
    $("models").value = selected;
    $("models").title = profile ? profile.name+" · "+profile.model : "添加服务";
    $("destination").textContent = profile?.configured
      ? "发送至 "+new URL(profile.base).host+" · "+($("remember").checked ? "本机存历史" : "不存历史")
      : "点击配置 API Key 和视觉模型 →";
    $("destination").title = profile ? profile.base+" · "+profile.model : "打开设置";
    warnTransfer();
  }
  function onChange(msg) {
    if (msg?.type!=="settingsChanged") return;
    if (msg.changed) controller?.abort();
    reloadProfiles(msg.changed || (msg.selection && !turns.length && !controller));
  }
  chrome.runtime.onMessage.addListener(onChange);
  signal.addEventListener("abort",()=>{
    controller?.abort();
    chrome.runtime.onMessage.removeListener(onChange);
  },{once:true});
  function resume(next) {
    if (controller) return notice("回答完成或停止后，可以继续添加截图。");
    $("library").hidden = true;
    if ($("viewer").open) $("viewer").close();
    editing = -1;
    showEditor(next);
  }
  async function takeScreenshot(e) {
    if (!e.isTrusted || controller) return;
    if (!await rpc("capture").catch(()=>false)) notice("截图失败，请稍后重试或点击工具栏图标。");
  }
  $("startShot").onclick = $("capture").onclick = takeScreenshot;
  $("options").onclick = $("destination").onclick = e => {
    if (e.isTrusted) rpc("options").catch(()=>notice("请从扩展图标打开设置。"));
  };
  $("history").onclick = () => openHistory(false);
  $("reset").onclick = () => reset();
  $("models").onchange = () => {
    select($("models").value);
    rpc("select",{value:selected}).catch(()=>notice("无法保存模型选择。"));
  };
  $("send").onclick = e => {
    if (!e.isTrusted) return;
    if (controller) controller.abort();
    else submit($("question").value);
  };
  $("question").onkeydown = e => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode===229 ||
        e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (!controller && !e.repeat && e.isTrusted) submit($("question").value);
  };
  $("dismiss").onclick = ()=>$("viewer").close();
  $("viewer").onclose = () => {
    if ($("editor").hidden && $("library").hidden) layout("normal");
    $("enlarged").width = $("enlarged").height = 0;
  };
  for (const button of root.querySelectorAll("[data-prompt]")) {
    button.onclick = () => draft(button.dataset.prompt,true);
  }
  bindHistory();
  reset();
  busy(false);
  reloadProfiles(true);
  if (image) showEditor(image,true);
  return {resume};

  function thumbnail(image,label) {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label",label);
    globalThis.snapAskPaint(canvas,image,460).catch(()=>notice("缩略图加载失败。"));
    return canvas;
  }

  function warnTransfer() {
    notice(lastBase && profile && lastBase !== profile.base ?
      "服务已切换。继续发送会把截图和最近对话交给新服务，可先点「新对话」。" : "");
  }
  function reset() {
    turns = [];
    drafts = [];
    renderDrafts();
    lastBase = null;
    threadId = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    draft("");
    placeholder("输入问题，Shift + Enter 换行");
    $("messages").replaceChildren();
    $("intro").hidden = false;
    notice("");
    $("scroll").scrollTop = 0;
  }
  function addImage(image) {
    if (editing < 0) drafts.push(image);
    else drafts[editing] = image;
    editing = -1;
    renderDrafts();
  }
  function renderDrafts() {
    $("attachments").replaceChildren();
    drafts.forEach((image,i)=>{
      const item = document.createElement("div");
      const crop = document.createElement("button");
      crop.type = "button";
      crop.title = "查看或裁剪截图 "+(i+1);
      const thumb = thumbnail(image,"截图 "+(i+1));
      crop.append(thumb);
      crop.onclick = () => { editing = i; showEditor(image,false,true); };
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "移除截图 "+(i+1);
      remove.onclick = () => { drafts.splice(i,1); renderDrafts(); };
      item.append(crop,remove);
      $("attachments").append(item);
    });
    $("attachments").scrollLeft = $("attachments").scrollWidth;
    $("intro").querySelector("h2").textContent = drafts.length ? "已添加 "+drafts.length+" 张截图" : "想聊点什么？";
    placeholder(drafts.length ? "针对这 "+drafts.length+" 张截图提问…" : "输入问题，Shift + Enter 换行");
  }
  function bubble(role,content,images=[]) {
    const node = document.createElement("div");
    node.className = role;
    if (role === "assistant") render(node,content);
    else node.textContent = content;
    if (images.length) {
      const strip = document.createElement("div");
      strip.className = "sent-images";
      images.forEach((image,i)=>{
        const thumb = thumbnail(image,"查看截图 "+(i+1));
        const button = document.createElement("button");
        button.append(thumb);
        button.onclick = async () => {
          try { await globalThis.snapAskPaint($("enlarged"),image); }
          catch { return notice("截图预览失败。"); }
          if (signal.aborted || $("viewer").open || !$("editor").hidden || !$("library").hidden) return;
          layout("edit");
          $("viewer").showModal();
        };
        strip.append(button);
      });
      node.prepend(strip);
    }
    $("messages").append(node);
    return node;
  }
  function busy(value) {
    $("startShot").disabled = value;
    $("attachments").inert = value;
    $("question").readOnly = value;
    $("compose").setAttribute("aria-busy",String(value));
    for (const id of ["reset","capture","models","history"]) $(id).disabled = value;
    $("send").disabled = false;
    $("send").textContent = value ? "停止" : "发送 ↑";
  }
  function bottom() { $("scroll").scrollTop = $("scroll").scrollHeight; }

  async function submit(text) {
    if (controller) return;
    const images = drafts.slice();
    const question = text.trim() || (images.length ? "请分析这些截图。" : "");
    if (!question) return;
    const request = controller = new AbortController();
    const config = profile;
    let mine, waiting, timer, paint, partial = "";
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(()=>request.abort("timeout"),120000);
    };
    function draw(text,complete) {
      const scroll = $("scroll");
      const follow = scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop < 55;
      waiting.className = complete ? "assistant" : "assistant streaming";
      render(waiting,text);
      if (follow) bottom();
    }
    watch();
    busy(true);
    notice("");
    try {
      if (!config?.configured) throw new Error("请点击下方链接配置所选服务的 API Key。");
      request.signal.throwIfAborted();
      $("intro").hidden = true;
      draft("");
      drafts = [];
      renderDrafts();
      placeholder("正在回答，完成后可继续输入…");
      mine = bubble("user",question,images);
      waiting = bubble("waiting",images.length ? "正在读图…" : "正在回答…");
      bottom();
      const answer = await ask(config,images,turns,question,request.signal,text=>{
        partial = text;
        watch();
        if (!paint) paint = setTimeout(()=>{ paint = null; draw(partial,false); },55);
      });
      clearTimeout(paint);
      request.signal.throwIfAborted();
      draw(answer,true);
      turns.push({role:"user",content:question,images},{role:"assistant",content:answer});
      lastBase = config.base;
      placeholder("继续追问，或添加更多截图…");
      if ($("remember").checked) {
        try { await rpc("save",{id:threadId,turns,model:config.model,base:lastBase}); }
        catch { notice("本次对话未保存，请检查本机存储空间。"); }
      }
    } catch (err) {
      clearTimeout(paint);
      if (partial) {
        draw(partial,true);
        waiting.classList.add("partial");
      } else {
        mine?.remove();
        waiting?.remove();
      }
      drafts = images;
      renderDrafts();
      draft(question);
      $("intro").hidden = turns.length > 0 || !!partial;
      if (request.signal.aborted) notice(request.signal.reason === "timeout" ? "请求超时，请稍后重试。" : "已停止。");
      else if (err instanceof TypeError) notice("连接失败，请检查网络、服务地址与域名权限。");
      else if (err instanceof SyntaxError) notice("服务返回格式异常，请核对接口类型和流式设置。");
      else notice(err.message);
    } finally {
      clearTimeout(timer);
      controller = null;
      busy(false);
    }
  }

  function bindHistory() {
    $("search").oninput = showRows;
    $("back").onclick = () => {
      $("library").hidden = true;
      if (fromEditor) { $("editor").hidden = false; layout("edit"); $("editor").focus({preventScroll:true}); }
      else layout("normal");
    };
    $("remember").onchange = async () => {
      await rpc("remember",{value:$("remember").checked}).catch(()=>{
        $("remember").checked = !$("remember").checked;
        notice("无法保存历史设置。");
      });
    };
    $("eraseAll").onclick = () => confirmDelete(null);
    $("no").onclick = () => { $("confirm").hidden = true; };
    $("yes").onclick = async () => {
      try {
        await rpc("erase",{id:pendingDelete});
        if (!pendingDelete || pendingDelete === threadId) reset();
        await openHistory(fromEditor);
      } catch { $("threads").textContent = "删除失败，请重试。"; }
    };
    $("library").addEventListener("keydown",e=>{
      if (e.key==="Escape" && !e.isComposing && e.keyCode!==229 && !e.repeat && !$("library").hidden) {
        if (!$("confirm").hidden) $("no").click();
        else $("back").click();
      }
    });
  }
  function confirmDelete(id) {
    pendingDelete = id;
    $("confirm").querySelector("span").textContent = id ? "删除这个对话及截图？" : "清空所有对话及截图？";
    $("confirm").hidden = false;
  }
  async function openHistory(first) {
    fromEditor = first;
    $("editor").hidden = $("confirm").hidden = true;
    layout("library");
    rows = [];
    $("threads").replaceChildren();
    $("eraseAll").disabled = true;
    $("library").hidden = false;
    $("search").value = "";
    $("search").focus({preventScroll:true});
    try { rows = await rpc("list"); showRows(); }
    catch { $("threads").textContent = "无法读取本地历史。"; }
  }
  function showRows() {
    $("threads").replaceChildren();
    $("eraseAll").disabled = !rows.length;
    const q = $("search").value.trim().toLowerCase();
    for (const row of rows) {
      if (![row.model,...row.turns.map(t=>t.content)].some(s=>s.toLowerCase().includes(q))) continue;
      const line = document.createElement("div");
      line.className = "thread row";
      const open = document.createElement("button");
      const info = document.createElement("small");
      open.textContent = row.turns[0].content.slice(0,75);
      info.textContent = new Date(row.updated).toLocaleString()+" · "+row.model;
      open.append(info);
      open.onclick = async () => {
        const stored = await rpc("images",{id:row.id}).catch(()=>null);
        if ($("library").hidden) return;
        if (!stored) return openHistory(fromEditor);
        const batches = typeof stored === "string" ? [[stored]] : stored;
        reset();
        threadId = row.id;
        lastBase = row.base;
        turns = row.turns.map((turn,i)=>({...turn,images:batches[i] || []}));
        $("intro").hidden = true;
        for (const turn of turns) bubble(turn.role,turn.content,turn.images);
        $("library").hidden = true;
        layout("normal");
        placeholder("继续追问，或添加更多截图…");
        warnTransfer();
        bottom();
      };
      const remove = document.createElement("button");
      remove.textContent = "删除";
      remove.onclick = () => confirmDelete(row.id);
      line.append(open,remove);
      $("threads").append(line);
    }
    if (!$("threads").children.length) $("threads").textContent = q ? "没有匹配的对话" : "还没有本地对话";
  }
};
