// Exercise the shipped closed shadow root through real clicks on a local fixture.
const {chromium} = require(process.env.PW_PATH || "playwright");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const assert = require("node:assert/strict");
(async()=>{
  const ext = path.resolve(__dirname,"extension");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),"snapask-closed-"));
  const ctx = await chromium.launchPersistentContext(tmp,{
    channel:"chromium",headless:true,deviceScaleFactor:2,viewport:{width:1280,height:800},
    args:["--force-device-scale-factor=2","--disable-extensions-except="+ext,"--load-extension="+ext]
  });
  try {
    ctx.setDefaultTimeout(6500);
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    await sw.evaluate(()=>chrome.storage.local.set({
      profiles:[{id:"t",name:"Test",base:"https://api.invalid/v1",protocol:"chat",models:["mock"],stream:false}],
      selected:JSON.stringify(["t","mock"]),"auth:t":{base:"https://api.invalid/v1",key:"dummy"}
    }));
    const page = ctx.pages()[0];
    let body;
    await ctx.route("https://api.invalid/**",route=>{
      body = route.request().postDataJSON();
      return route.fulfill({json:{choices:[{message:{content:"OK"}}]}});
    });
    await ctx.route("https://example.invalid/**",route=>route.fulfill({
      headers:{"content-security-policy":"default-src 'none'; require-trusted-types-for 'script'"},
      contentType:"text/html",body:'<!doctype html><button id="test">Page</button>'
    }));
    await page.goto("https://example.invalid/");
    await page.bringToFront();
    await page.click("#test");
    const original = await sw.evaluate(async ()=>{
      const url = await chrome.tabs.captureVisibleTab(undefined,{format:"jpeg",quality:92});
      const bytes = Uint8Array.from(atob(url.split(",")[1]),c=>c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
      const size = [bitmap.width,bitmap.height];
      bitmap.close();
      return size;
    });
    console.log("Capture size",original,await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]));
    await page.evaluate(()=>{
      window.changes = [];
      window.addEventListener("blur",()=>changes.push("blur"));
      document.addEventListener("visibilitychange",()=>changes.push(document.visibilityState));
    });
    await page.locator("[data-snapask-dock]").click();
    const host = page.locator("[data-snapask-sidebar]");
    await host.waitFor();
    const width = w=>page.waitForFunction(w=>document.querySelector("[data-snapask-sidebar]")?.offsetWidth===w,w);
    await page.waitForTimeout(400);
    await page.mouse.click(905,740);
    await width(1280);
    await page.mouse.move(30,30);
    await page.mouse.down();
    await page.mouse.move(480,250,{steps:5});
    await page.mouse.up();
    await page.keyboard.press("Enter");
    await width(426);
    await page.mouse.click(980,682);
    await page.keyboard.type("Focus test");
    await page.mouse.click(1216,30); // minimize with an unsent draft
    await page.locator("[data-snapask-dock]").click();
    await page.waitForSelector("[data-snapask-sidebar]");
    await page.mouse.click(1120,682);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    assert.equal(page.frames().length,1);
    assert.equal(body.messages.at(-1).content[1].type,"image_url");
    const size = await sw.evaluate(async url=>{
      const bytes = Uint8Array.from(atob(url.split(",")[1]),c=>c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
      const result = [bitmap.width,bitmap.height];
      bitmap.close();
      return result;
    },body.messages.at(-1).content[1].image_url.url);
    console.log("2x crop",size);
    assert.deepEqual(size,[900,440]);
    await page.mouse.click(1100,31); // history
    await page.waitForTimeout(300);
    await page.keyboard.type("Focus");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    assert(body && JSON.stringify(body).includes("Focus test"));
    const state = await page.evaluate(()=>({
      events:window.changes,visibility:document.visibilityState,focused:document.hasFocus(),
      closed:document.querySelector("[data-snapask-sidebar]").shadowRoot===null
    }));
    console.log("Closed root with CSP, capture, type, minimize, reopen, send and search history",state);
    assert.deepEqual(state,{events:[],visibility:"visible",focused:true,closed:true});
    console.log("PASS");
  } finally {
    await ctx.close();
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{ console.error(e); process.exitCode=1; });
