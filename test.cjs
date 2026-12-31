// Run with Node and Playwright installed. The browser profile and extension copy are disposable.
const { chromium } = require(process.env.PW_PATH || "playwright");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "snapask-"));
const ext = path.join(tmp, "fixture");
fs.cpSync(path.join(__dirname, "extension"), ext, { recursive:true });
// Playwright locators can only traverse open roots. Change the disposable copy only.
const sidebarSource = path.join(ext,"sidebar.js");
fs.writeFileSync(sidebarSource,fs.readFileSync(sidebarSource,"utf8").replace('mode:"closed"','mode:"open"'));
fs.appendFileSync(path.join(ext,"background.js"),"\nglobalThis.capture = capture;\n");
(async () => {
  const launch = () => chromium.launchPersistentContext(path.join(tmp,"profile"), {
    channel:"chromium",headless:true,viewport:{width:1280,height:800},
    args:["--disable-extensions-except="+ext,"--load-extension="+ext]
  });
  let ctx = await launch();
  ctx.setDefaultTimeout(5500);
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker", {timeout:7000});
    const root = sw.url().replace("background.js","");
    console.log("Loaded", root);
    const command = await sw.evaluate(async () => (await chrome.commands.getAll()).find(c => c.name === "_execute_action"));
    assert.equal(command.shortcut,"Alt+4");
    console.log("Registered",command.shortcut);
    await sw.evaluate(()=>chrome.storage.local.set({prefs:{base:"https://api.invalid/v1",model:"old-model"}}));
    const requests = [];
    let releaseReply;
    const replyGate = new Promise(resolve => { releaseReply = resolve; });
    await ctx.route("https://test.invalid/**", route => route.fulfill({
      contentType:"text/html; charset=utf-8", body:`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
        <style>
          body{margin:0;background:#f5f7f9;color:#24384e;font:16px/1.6 "Microsoft YaHei",sans-serif}
          header{background:#fff;padding:22px 64px;border-bottom:1px solid #dbe3ee;color:#3960a7;letter-spacing:1px;font-weight:bold}
          main{margin:60px 64px;width:690px} h1{font-size:38px;letter-spacing:-1px;margin:14px 0}p{color:#526479}
          small{font-weight:bold;color:#395c9b;letter-spacing:2px}
          section{margin-top:38px;padding:28px;background:white;border:1px solid #dde6ee;border-radius:16px}
          div{display:flex;align-items:center;gap:20px;margin:24px 0 0}
          i{background:#5075bd;border-radius:0 6px 6px 0;height:24px}
        </style>
        <header>松林书店　 /　 经营月报</header><main><small>示例数据　·　2026 年 6 月</small>
        <h1>读者更喜欢哪类书？</h1><p>六月共售出 1,260 本图书。文学和科普的销量位居前两名。</p>
        <section><strong>各类别销量（本）</strong>
        <div>文学<i style="width:465px"></i>480</div><div>科普<i style="width:310px"></i>320</div>
        <div>历史<i style="width:252px"></i>260</div><div>艺术<i style="width:194px"></i>200</div>
        </section></main></html>`
    }));
    await ctx.route(/^https:\/\/(api|second)\.invalid\//, async route => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (route.request().url().includes("second.invalid")) {
        if (body.input[0].content === "纯文字测试") await replyGate;
        assert.equal(route.request().headers().authorization,"Bearer dummy-two");
        assert.equal(route.request().url(),"https://second.invalid/v1/responses");
        const text = "公式 $x^2$ 与 **粗体**";
        return route.fulfill({contentType:"text/event-stream",body:'data: '+JSON.stringify({type:"response.output_text.delta",delta:text})+'\n\ndata: {"type":"response.completed"}\n\n'});
      }
      assert.equal(route.request().headers().authorization,"Bearer dummy-key");
      assert.equal(route.request().url(),"https://api.invalid/v1/chat/completions");
      const parts = ["**文学和科普**合计售出 800 本，约占总销量的 **63.49%**。\n\n","$$\\frac{480+320}{1260} \\times 100\\% \\approx 63.49\\%$$\n\n","| 类型 | 销量 |\n|---|---|\n| 文学 | 480 |\n| 科普 | 320 |"];
      const stream = parts.map(content=>'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\r\n\r\n').join("");
      await route.fulfill({contentType:"text/event-stream",body:stream+"data: [DONE]\n\n"});
    });
    const page = ctx.pages()[0];
    page.on("console",msg=>console.log("page",msg.text().slice(0,250)));
    page.on("pageerror", err=>console.log("error",err.message));
    const options = await ctx.newPage();
    await options.goto(root+"options.html");
    await options.waitForFunction(()=>document.querySelector("#model").value==="old-model");
    assert.equal(await options.innerText("#shortcut"),command.shortcut);
    await options.fill("#name","演示服务");
    await options.fill("#model","vision-one，vision-two");
    await options.fill("#key","dummy-key");
    await options.click(".primary");
    await options.waitForTimeout(300);
    console.log(await options.innerText("#status"));
    await options.click("#add");
    await options.fill("#name","备用服务");
    await options.fill("#base","https://second.invalid/v1/responses");
    await options.selectOption("#protocol","responses");
    await options.fill("#model","vision-three");
    await options.fill("#key","dummy-two");
    await options.click(".primary");
    await options.waitForSelector("#status:has-text('已保存')");
    await options.close();
    await page.goto("https://test.invalid/");
    await page.bringToFront();
    const waitPanel = async () => {
      await page.waitForSelector("#question:not([readonly])",{state:"attached"});
      await page.waitForFunction(()=>document.querySelector("[data-snapask-sidebar]").shadowRoot.querySelector("#models").options.length>0);
      assert.equal(page.frames().length,1);
      return page;
    };
    const capture = async () => {
      const [loaded] = await Promise.all([waitPanel(), sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
        await capture(tab);
      })]);
      return loaded;
    };
    const dock = page.locator("[data-snapask-dock]");
    await dock.waitFor();
    if (process.env.SNAPASK_PREVIEW) await page.screenshot({path:path.join(__dirname,"dock.png")});
    const composerFocus = () => page.evaluate(()=>document.querySelector("[data-snapask-sidebar]").shadowRoot.activeElement?.id || "");
    await page.evaluate(()=>{
      window.focusEvents = [];
      window.addEventListener("blur",()=>focusEvents.push("blur"));
      document.addEventListener("visibilitychange",()=>focusEvents.push(document.visibilityState));
    });
    const [panel] = await Promise.all([waitPanel(),dock.click()]);
    assert.equal(await page.innerText("#startShot kbd"),command.shortcut);
    assert.equal(await composerFocus(),"","Opening should not focus the composer");
    assert.equal(await panel.isVisible("#editor"),false);
    assert.equal(await panel.locator("#attachments canvas").count(),0);
    await page.click("#question");
    const events = await page.evaluate(()=>window.focusEvents.slice());
    console.log("Page events on open and typing focus",events);
    assert.deepEqual(events,[]);
    await page.fill("#question","文学和科普合计占总销量的多少？");
    const host = page.locator("[data-snapask-sidebar]");
    assert.deepEqual(await host.boundingBox(),{x:854,y:0,width:426,height:800});
    await page.press("#resize","ArrowLeft");
    assert.equal((await host.boundingBox()).width,442);
    await page.press("#resize","ArrowRight");
    await page.click("#dock");
    assert.equal((await host.boundingBox()).height,700);
    await page.click("#dock");
    assert.equal(await page.inputValue("#question"),"文学和科普合计占总销量的多少？");
    await page.press("#question","Shift+Enter");
    assert((await page.inputValue("#question")).endsWith("\n"));
    await page.press("#question","Backspace");
    for (const init of [{isComposing:true},{repeat:true},{ctrlKey:true},{altKey:true},{metaKey:true}]) {
      await page.dispatchEvent("#question","keydown",{key:"Enter",...init});
    }
    assert.equal(requests.length,0);
    if (process.env.SNAPASK_PREVIEW) await page.screenshot({path:path.join(__dirname,"chat.png")});
    await page.click("#capture");
    await panel.waitForSelector("#editor:visible");
    console.log("Panel",await page.innerText("#destination"));
    const first = await panel.locator("#full").evaluate(el=>el.toDataURL());
    assert.equal(requests.length,0);
    await panel.waitForTimeout(250);
    const r = await panel.locator("#full").boundingBox();
    console.log("Editor bounds",r);
    const checkBrightness = async () => {
      const shot = await page.screenshot();
      const differences = await page.locator("#full").evaluate(async (canvas,png)=>{
        const bytes = Uint8Array.from(atob(png),c=>c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes],{type:"image/png"}));
        const shown = document.createElement("canvas");
        shown.width = bitmap.width;
        shown.height = bitmap.height;
        shown.getContext("2d").drawImage(bitmap,0,0);
        bitmap.close();
        const sample = (el,x,y)=>el.getContext("2d").getImageData(x,y,1,1).data;
        return [[20,185],[822,410],[1130,190],[1070,702],[100,310],[402,405]].map(([x,y])=>{
          const actual = sample(shown,x,y), expected = sample(canvas,x,y);
          return Math.max(...Array.from(actual,(channel,i)=>Math.abs(channel-expected[i])));
        });
      },shot.toString("base64"));
      console.log("Max color difference per sample",differences);
      assert(Math.max(...differences)<=1,"Editor must leave the screenshot at its original brightness");
    };
    await checkBrightness();
    await page.mouse.move(40,92);
    await page.mouse.down();
    await page.mouse.move(680,492,{steps:5});
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.move(770,616,{steps:3});
    await page.mouse.up();
    await checkBrightness();
    if (process.env.SNAPASK_PREVIEW) await page.screenshot({path:path.join(__dirname,"selection.png")});
    for (const init of [{key:"Escape",isComposing:true},{key:"Enter",isComposing:true},
      {key:"Enter",repeat:true},{key:"Enter",ctrlKey:true},{key:"Escape",altKey:true}]) {
      await panel.dispatchEvent("#editor","keydown",init);
      assert.equal(await panel.isVisible("#editor"),true);
    }
    await page.keyboard.press("Enter");
    await panel.waitForSelector("#attachments canvas");
    await panel.waitForTimeout(200);
    assert.notEqual(await composerFocus(),"question");
    assert.equal(await page.inputValue("#question"),"文学和科普合计占总销量的多少？");
    console.log("Cropped");
    await page.click("#attachments button:first-child");
    await page.waitForSelector("#editor.recrop:visible");
    assert.equal(await page.locator("#full").evaluate(el=>el.width),730);
    await page.click("#restore");
    await page.waitForSelector("#editor",{state:"hidden"});
    await page.selectOption("#models",{index:1});
    await page.fill("#question","文学和科普合计占总销量的多少？");
    assert.equal(requests.length,0);
    await page.click("#send");
    await panel.waitForSelector(".assistant:not(.streaming) strong");
    assert.equal(await panel.innerText(".assistant strong"),"文学和科普");
    assert.equal(await panel.locator(".assistant b").count(),0);
    assert.equal(await panel.locator(".assistant .katex").count(),1);
    assert.equal(await panel.locator(".assistant table").count(),1);
    assert.equal(requests[0].model,"vision-two");
    assert.equal(requests[0].stream,true);
    await page.waitForSelector("#question:not([readonly])");
    await panel.evaluate(()=>document.fonts.ready);
    if (process.env.SNAPASK_PREVIEW) await page.screenshot({path:path.join(__dirname,"preview.png")});
    const sent = requests[0].messages[1].content[1].image_url.url;
    const sentWidth = await page.evaluate(async src=>(await createImageBitmap(await (await fetch(src)).blob())).width,sent);
    assert.equal(sentWidth,730);
    const firstThumb = await page.locator(".sent-images canvas").first().evaluate(el=>el.toDataURL());
    await page.fill("#question","接着说");
    await page.press("#question","Enter");
    await panel.waitForSelector(".assistant:nth-child(4)");
    await page.waitForSelector("#question:not([readonly])");
    assert.equal(await composerFocus(),"question","Keyboard send retains the composer");
    assert.equal(requests[1].messages.length,4);
    assert.equal(JSON.stringify(requests[1]).split("base64,").length,2);
    await page.fill("#question","对比三张图");
    await page.click("#capture");
    await panel.waitForSelector("#editor:visible");
    await panel.waitForFunction(()=>document.querySelector("[data-snapask-sidebar]").offsetWidth===1280);
    const full = await panel.locator("#full").evaluate(el=>el.toDataURL());
    assert(full===first,"Second capture should not include the floating panel");
    await page.mouse.move(62,315);
    await page.mouse.down();
    await page.mouse.move(740,590,{steps:4});
    await page.mouse.up();
    await panel.click("#apply");
    await panel.waitForSelector("#attachments canvas");
    await page.waitForTimeout(600);
    await sw.evaluate(async () => capture((await chrome.tabs.query({active:true,currentWindow:true}))[0]));
    await panel.waitForSelector("#editor:visible");
    await panel.waitForFunction(()=>document.querySelector("[data-snapask-sidebar]").offsetWidth===1280);
    await page.mouse.move(58,116);
    await page.mouse.down();
    await page.mouse.move(690,270,{steps:4});
    await page.mouse.up();
    await panel.click("#apply");
    await panel.waitForSelector("#attachments div:nth-child(2)");
    assert.equal(await page.inputValue("#question"),"对比三张图");
    assert.equal(await panel.locator(".assistant").count(),2);
    await panel.waitForFunction(()=>document.querySelector("[data-snapask-sidebar]").offsetWidth===426);
    if (process.env.SNAPASK_PREVIEW) await page.screenshot({path:path.join(__dirname,"multi.png")});
    await page.selectOption("#models",{index:2});
    await page.press("#question","Enter");
    await panel.waitForSelector(".assistant:nth-child(6) .katex");
    assert.equal(requests[2].input.length,5);
    assert.equal(requests[2].input[4].content.length,3);
    assert.equal(new Set([sent,...requests[2].input[4].content.slice(1).map(p=>p.image_url)]).size,3);
    assert.equal(JSON.stringify(requests[2]).split("base64,").length,4);
    assert.equal(requests[2].input[0].content[1].image_url,sent);
    await page.click("#minimize");
    await panel.waitForTimeout(200);
    await dock.click();
    await page.waitForSelector("#question:visible");
    assert.equal(await panel.evaluate(()=>document.hasFocus()),true);
    assert.equal(await panel.locator(".assistant").count(),3);
    await panel.waitForTimeout(200);
    const panel2 = panel;
    console.log("Recapture");
    await page.click("#reset");
    await page.click("#history");
    await panel2.waitForSelector("#library:visible");
    await panel2.fill("#search","不存在的内容");
    await panel2.waitForSelector("#threads:has-text('没有匹配')");
    await panel2.fill("#search","文学");
    await panel2.click(".thread button:first-child");
    await panel2.waitForSelector("#library",{state:"hidden"});
    assert(await panel2.locator(".sent-images canvas").first().evaluate(el=>el.toDataURL()) === firstThumb,"History should restore the cropped image");
    assert.equal(await panel2.locator(".sent-images canvas").count(),3);
    await panel2.locator(".sent-images button").last().click();
    await panel2.waitForSelector("#viewer[open]");
    await panel2.click("#dismiss");
    await panel2.waitForFunction(()=>document.querySelector("[data-snapask-sidebar]").offsetWidth===426);
    assert.equal(await panel2.locator(".assistant").count(),3);
    await page.click("#history");
    await panel2.waitForSelector("#library:visible");
    await panel2.click(".thread button:last-child");
    await panel2.click("#yes");
    await panel2.waitForSelector("#threads:has-text('还没有')");
    await panel2.uncheck("#remember");
    await panel2.click("#back");
    await page.fill("#question","纯文字测试");
    await page.click("#send");
    await panel2.waitForSelector(".waiting");
    await page.evaluate(()=>{
      const input=document.createElement("input");
      input.id="page-notes";
      input.style.cssText="position:fixed;top:12px;left:20px";
      document.body.append(input);
    });
    await page.fill("#page-notes","页面输入中");
    releaseReply();
    await panel2.waitForSelector(".assistant .katex");
    await page.waitForSelector("#question:not([readonly])");
    await page.keyboard.type(" OK");
    assert.equal(await page.inputValue("#page-notes"),"页面输入中 OK","The reply must not move the caret");
    console.log("Focus and keyboard behavior passed");
    assert.equal(requests[3].input[0].content,"纯文字测试");
    await page.click("#reset");
    console.log("Streaming");
    await sw.evaluate(()=>{
      const original = self.fetch;
      self.fetch = async (url,options) => {
        if (!url.startsWith("https://second.invalid/")) return original(url,options);
        const {signal} = options;
        return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener("abort",()=>controller.error(signal.reason));
          const line = 'data: '+JSON.stringify({type:"response.output_text.delta",delta:"测试 **流式** <b>原文</b>"})+'\r\n\r\n';
          const bytes = new TextEncoder().encode(line);
          for (const b of bytes) controller.enqueue(Uint8Array.of(b));
        }
      }),{headers:{"content-type":"text/event-stream"}});
      };
    });
    await page.fill("#question","中断测试");
    assert.equal(await page.inputValue("#question"),"中断测试");
    await page.click("#send");
    await panel2.waitForSelector(".streaming strong");
    assert.equal(await panel2.locator(".streaming b").count(),0);
    assert.equal(await page.innerText("#send"),"停止");
    await page.click("#send");
    await panel2.waitForSelector(".partial");
    await page.waitForSelector("#question:not([readonly])");
    assert.notEqual(await composerFocus(),"question");
    console.log("Stream stopped");
    assert.equal(await page.inputValue("#question"),"中断测试");
    await page.click("#capture");
    await panel2.waitForSelector("#editor:visible");
    await page.keyboard.press("Escape");
    await panel2.waitForSelector("#editor",{state:"hidden"});
    await page.waitForSelector("#question:not([readonly])");
    await page.click("#close");
    await page.waitForTimeout(200);
    assert.equal(page.frames().length,1);
    assert.equal(await host.count(),0);
    const third = await capture();
    console.log("Escape and history");
    await third.waitForSelector("#editor:visible");
    assert.equal(await composerFocus(),"editor");
    await third.click("#archive");
    await third.waitForSelector("#threads:has-text('还没有')");
    assert.equal(await third.isChecked("#remember"),false);
    await third.click("#back");
    await third.waitForSelector("#editor:visible");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    assert.equal(page.frames().length,1);
    assert.equal(await host.count(),0);
    await page.waitForTimeout(600);
    const direct = await capture();
    await direct.waitForSelector("#editor:visible");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(250);
    assert.equal(await host.count(),0,"Esc dismisses the initial editor without a mouse click");
    const allEvents = await page.evaluate(()=>window.focusEvents);
    console.log("All in-page interactions",allEvents);
    assert.deepEqual(allEvents,[]);
    await ctx.close();
    console.log("Restart");
    ctx = await launch();
    ctx.setDefaultTimeout(5500);
    const sw2 = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker",{timeout:8000});
    assert(await sw2.evaluate(async()=> (await chrome.storage.local.get("auth:first"))["auth:first"]?.key==="dummy-key"));
    const manage = await ctx.newPage();
    await manage.goto(root+"options.html");
    await manage.selectOption("#profiles","first");
    await manage.click("#clear");
    await manage.waitForSelector("#status:has-text('已清除')");
    assert(await sw2.evaluate(async()=>!(await chrome.storage.local.get("auth:first"))["auth:first"]));
    await manage.selectOption("#profiles",{index:1});
    manage.once("dialog",dialog=>dialog.accept());
    await manage.click("#remove");
    await manage.waitForFunction(()=>document.querySelector("#profiles").length===1);
    assert(await sw2.evaluate(async()=>!Object.keys(await chrome.storage.local.get()).some(k=>k.startsWith("auth:"))));
    console.log("PASS");
  } finally {
    await ctx.close();
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
