// Paint local screenshots as pixels. No page image URLs, remote fetches or draggable data links.
globalThis.snapAskPaint = async function paint(canvas, url, maxSide=Infinity) {
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(",")+1)),c=>c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
  try {
    const scale = Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
  } finally {
    bitmap.close();
  }
};
globalThis.snapAskEditor = function editor($,layout,onImage,openHistory,signal,notice) {
  let generation = 0;
  const box = $("imageBox"), selection = $("selection"), full = $("full"), tools = $("tools");
  let initial, source, drag, rect;
  for (const side of ["nw","n","ne","e","se","s","sw","w"]) {
    const handle = document.createElement("i");
    handle.dataset.side = side;
    handle.style.left = (side.includes("w") ? 0 : side.includes("e") ? 100 : 50)+"%";
    handle.style.top = (side.includes("n") ? 0 : side.includes("s") ? 100 : 50)+"%";
    handle.style.cursor = side+"-resize";
    selection.append(handle);
  }
  const clamp = (x, max=1) => Math.min(max,Math.max(0,x));
  function exit() {
    generation++;
    source = null;
    full.width = full.height = 0;
    $("editor").hidden = true;
    drag = null;
    layout("normal");
  }
  function cancel() {
    if (initial) layout("close");
    else exit();
  }
  function place() {
    const b = full.getBoundingClientRect();
    const w = tools.offsetWidth, h = tools.offsetHeight;
    let x = (innerWidth-w)/2, y = innerHeight-h-20;
    if (rect) {
      x = (rect.x+rect.w)*b.width+b.left-w;
      y = (rect.y+rect.h)*b.height+b.top+10;
      if (y+h>innerHeight-6) y = rect.y*b.height+b.top-h-10;
      if (y<6) y = innerHeight-h-10;
    }
    tools.style.left = clamp(x, innerWidth-w-6)+"px";
    tools.style.top = y+"px";
  }
  function point(e) {
    const b = full.getBoundingClientRect();
    return { x:clamp((e.clientX-b.left)/b.width), y:clamp((e.clientY-b.top)/b.height) };
  }
  function pixels() {
    const width = full.width, height = full.height;
    const x = Math.round(rect.x*width), y = Math.round(rect.y*height);
    return [x,y,Math.round((rect.x+rect.w)*width)-x,Math.round((rect.y+rect.h)*height)-y];
  }
  function draw(e) {
    if (!drag) return;
    const {x,y} = point(e);
    if (drag.side) {
      const r = drag.start;
      const a = drag.side.includes("w") ? x : r.x;
      const b = drag.side.includes("e") ? x : r.x+r.w;
      const c = drag.side.includes("n") ? y : r.y;
      const d = drag.side.includes("s") ? y : r.y+r.h;
      rect = {x:Math.min(a,b),y:Math.min(c,d),w:Math.abs(b-a),h:Math.abs(d-c)};
    } else if (drag.move) {
      const {w,h} = drag.move;
      rect = {x:clamp(drag.move.x+x-drag.x,1-w), y:clamp(drag.move.y+y-drag.y,1-h),w,h};
    } else {
      rect = {x:Math.min(x,drag.x), y:Math.min(y,drag.y), w:Math.abs(x-drag.x), h:Math.abs(y-drag.y)};
    }
    Object.assign(selection.style, {left:rect.x*100+"%", top:rect.y*100+"%",
      width:rect.w*100+"%", height:rect.h*100+"%"});
    const [,,w,h] = pixels();
    $("dimensions").textContent = w+" × "+h;
    selection.dataset.size = $("dimensions").textContent;
    selection.hidden = false;
    $("apply").disabled = w<4 || h<4;
  }
  box.onpointerdown = e => {
    if (e.button !== 0 || !full.width || drag) return;
    $("editor").focus({preventScroll:true});
    drag = {...point(e), move:e.target===selection ? rect : null,side:e.target.dataset.side,start:rect};
    selection.classList.add("dragging");
    box.setPointerCapture(e.pointerId);
    $("hint").hidden = true;
    tools.style.visibility = "hidden";
    draw(e);
  };
  box.onpointermove = draw;
  box.onpointerup = e => {
    if (!drag) return;
    draw(e);
    drag = null;
    selection.classList.remove("dragging");
    if ($("apply").disabled) reset();
    tools.style.visibility = "";
    place();
  };
  box.onpointercancel = () => { reset(); place(); };
  box.ondblclick = () => { if (!$("apply").disabled) $("apply").click(); };
  $("editor").oncontextmenu = e => {
    e.preventDefault();
    if (rect) { reset(); place(); }
    else cancel();
  };
  $("cancel").onclick = cancel;
  $("archive").onclick = () => openHistory(true);
  $("restore").onclick = () => { onImage(source); exit(); };
  $("apply").onclick = () => {
    if (!rect || drag) return;
    const [x,y,w,h] = pixels();
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(full,x,y,w,h,0,0,w,h);
    onImage(canvas.toDataURL("image/jpeg",0.95));
    exit();
  };
  $("editor").addEventListener("keydown", e => {
    if ($("editor").hidden || !$("library").hidden || e.isComposing || e.keyCode===229 ||
        e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === "Escape") cancel();
    if (e.key === "Enter" && e.target.tagName !== "BUTTON") {
      e.preventDefault();
      $("apply").click();
    }
  });
  window.addEventListener("resize", () => { if (!$("editor").hidden) place(); },{signal});
  function reset() {
    rect = drag = null;
    selection.classList.remove("dragging");
    $("hint").hidden = false;
    $("dimensions").textContent = "";
    tools.style.visibility = "";
    selection.hidden = $("apply").disabled = true;
  }
  return async (image, first=false, recrop=false) => {
    const next = ++generation;
    const canvas = document.createElement("canvas");
    try { await globalThis.snapAskPaint(canvas,image); }
    catch {
      if (next!==generation || signal.aborted) return;
      exit();
      notice("无法读取截图，请重新截图。");
      return;
    }
    if (next!==generation || signal.aborted) return;
    source = image;
    initial = first;
    reset();
    $("editor").hidden = false;
    $("editor").classList.toggle("recrop",recrop);
    $("restore").textContent = recrop ? "用原图" : "截全屏";
    full.width = canvas.width;
    full.height = canvas.height;
    full.getContext("2d").drawImage(canvas,0,0);
    canvas.width = canvas.height = 0;
    layout("edit");
    // The modal owns Enter/Escape only while the user is selecting a region.
    $("editor").focus({preventScroll:true});
    place();
  };
};
