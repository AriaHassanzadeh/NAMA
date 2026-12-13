// Real Goal-question behavior with installed Chrome/CDP; no test packages.
// Browser profiles and screenshots stay in the OS temporary directory.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const artifacts = await mkdtemp(path.join(tmpdir(), "nama-analyze-goal-"));
const profile = path.join(artifacts, "chrome-profile");
const origin = new URL(process.env.APP_ORIGIN ?? "http://127.0.0.1:3000/").origin;
const store = "nama-analyze-entry-v1";
const chrome = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", "--disable-gpu", "--no-proxy-server", "--no-first-run", "--disable-extensions",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { windowsHide: true, stdio: "ignore" });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pending = new Map();
const pageErrors = [];
let sequence = 0;
let socket;
let launchError;
chrome.on("error", (error) => { launchError = error; });

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, {
      resolve(value) { clearTimeout(timer); resolve(value); },
      reject(error) { clearTimeout(timer); reject(error); },
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

async function waitFor(fn, label) {
  for (let index = 0; index < 240; index++) {
    if (launchError) throw launchError;
    const value = await fn();
    if (value) return value;
    await delay(125);
  }
  throw new Error(`Timed out: ${label}`);
}

async function waitForIdea() {
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/, '') === '/start/idea' && !!document.querySelector('#entryAnswer')"), "Idea route");
  await waitFor(() => evaluate("document.querySelectorAll('.entry-examples button').length === 3 || !!document.querySelector('.entry-examples-error')"), "mounted Idea form");
}

async function waitForCustomer() {
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/, '') === '/start/customer' && !!document.querySelector('#entryMarket')"), "Customer route and fields");
  await evaluate("document.fonts.ready.then(() => true)");
  await delay(100);
}

async function waitForGoal() {
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/, '') === '/start/goal' && document.querySelectorAll('.entry-choice[data-goal]').length === 3 && !!document.querySelector('#entryAnswer')"), "Goal route and choices");
  await evaluate("document.fonts.ready.then(() => true)");
  await delay(100);
}

async function fill(selector, text) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(); document.querySelector(${JSON.stringify(selector)}).select()`);
  await send("Input.insertText", { text });
  await waitFor(() => evaluate(`document.querySelector(${JSON.stringify(selector)}).value === ${JSON.stringify(text)}`), "field input");
}

async function enter(modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", modifiers, windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", modifiers, windowsVirtualKeyCode: 13 });
}

async function screenshot(name) {
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  await writeFile(path.join(artifacts, `${name}.png`), Buffer.from(result.data, "base64"));
}

const state = (field) => evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(store)}))?.[${JSON.stringify(field)}]`);
const chooseGoal = (value) => evaluate(`document.querySelector('.entry-choice[data-goal=${value}]').click()`);
async function homeAndReturn() {
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/,'') === '/workspace/home' && !!document.querySelector('.ws-app')"), "completed questions enter Home");
  await evaluate("history.back()");
  await waitForGoal();
}
async function saveGoal() {
  await evaluate("document.querySelector('.entry-send').click()");
  await homeAndReturn();
  await waitFor(() => evaluate("!!document.querySelector('#entry-save-status')?.textContent.trim()"), "Goal saved acknowledgement");
}

async function changeDraftInAnotherTab(port, patch) {
  const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(origin + "/")}`, { method: "PUT" })).json();
  const other = new WebSocket(tab.webSocketDebuggerUrl);
  let id = 0;
  await new Promise((resolve, reject) => {
    other.addEventListener("open", resolve, { once: true });
    other.addEventListener("error", reject, { once: true });
  });
  const run = (expression) => new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => { other.removeEventListener("message", receive); reject(new Error("Second-tab CDP timeout")); }, 15000);
    function receive({ data }) {
      const message = JSON.parse(data);
      if (message.id !== requestId) return;
      clearTimeout(timer);
      other.removeEventListener("message", receive);
      if (message.error || message.result?.exceptionDetails) reject(new Error("Second-tab draft update failed"));
      else resolve(message.result.result.value);
    }
    other.addEventListener("message", receive);
    other.send(JSON.stringify({ id: requestId, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
  });
  try {
    await waitFor(() => run(`location.origin === ${JSON.stringify(origin)}`), "same-origin second tab");
    await run(`localStorage.setItem(${JSON.stringify(store)},JSON.stringify({...JSON.parse(localStorage.getItem(${JSON.stringify(store)})),...${JSON.stringify(patch)}}))`);
  } finally {
    other.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`);
    await send("Page.bringToFront");
  }
}

try {
  const port = await waitFor(async () => {
    try { return (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
    catch { return false; }
  }, "Chrome startup");
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const callback = pending.get(message.id);
      if (!callback) return;
      pending.delete(message.id);
      if (message.error) callback.reject(new Error(message.error.message)); else callback.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      pageErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.bringToFront");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await send("Emulation.setDeviceMetricsOverride", { width:1440,height:1000,deviceScaleFactor:1,mobile:false });
  await send("Page.navigate", { url: origin + "/start/goal" });
  await waitForIdea();
  assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal]').length"), 0);
  const idea = "برند پوشاک ساده برای مشتری‌های روزمره";
  await fill("#entryAnswer", idea);
  await enter();
  await waitForCustomer();
  await send("Page.navigate", { url: origin + "/start/goal" });
  await waitForCustomer();
  assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal]').length"), 0);
  console.log("PASS direct Goal access returns to the first incomplete Idea or Customer step");

  const customer = "خانم‌های شاغل که پوشاک ساده و باکیفیت می‌خواهند";
  const market = "تهران و سراسر ایران";
  await fill("#entryAnswer", customer);
  await fill("#entryMarket", market);
  const budget = await evaluate("(() => {const select=document.querySelector('#entryBudget');select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}));return select.value;})()");
  await evaluate("document.querySelector('.entry-choice[data-audience=consumer]').click()");
  await evaluate("document.querySelector('.entry-send').click()");
  await waitForGoal();
  assert.equal(await state("customerSaved"), true);
  assert.equal(await evaluate("document.querySelectorAll('.entry-progress button:disabled').length"), 0);
  assert.equal(await evaluate("document.querySelector('#entryAnswer').maxLength"), 2000);
  assert.equal(await evaluate("!!document.querySelector('label[for=entryAnswer]')"), true);
  assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal][aria-pressed=false]').length"), 3);
  await evaluate(`localStorage.setItem(${JSON.stringify(store)},JSON.stringify({...JSON.parse(localStorage.getItem(${JSON.stringify(store)})),workspaceName:'نام دستی فضای من',source:'instagram'}))`);
  console.log("PASS valid Customer continues to Goal with labelled optional note and usable progress navigation");

  await evaluate("document.querySelector('.entry-send').click()");
  await waitFor(() => evaluate("!!document.querySelector('#entryError')?.textContent.trim()"), "required Goal validation");
  assert.equal(await evaluate("document.activeElement.getAttribute('data-goal')"),"market","missing selection focuses the first Goal choice");
  await fill("#entryAnswer", "می‌خواهم مسیر شروع کارم روشن‌تر شود.");
  await enter();
  await waitFor(() => evaluate("!!document.querySelector('#entryError')?.textContent.trim()"), "note alone cannot replace Goal selection");
  assert.notEqual(await state("goalSaved"), true);
  await chooseGoal("market");
  await fill("#entryAnswer", "");
  await saveGoal();
  assert.equal(await state("goal"), "market");
  assert.equal(await state("goalNote"), "");
  assert.equal(await state("goalSaved"), true);
  assert.equal(await state("completed"), true);
  assert.equal(await evaluate("location.pathname.replace(/\\/$/, '')"), "/start/goal");
  assert.equal(await evaluate("location.search"), "");
  console.log("PASS Goal selection is required, note alone is rejected, and an empty optional note completes into real Home");

  for (const goal of ["competitors", "opportunity", "market"]) {
    if (goal === "competitors") {
      await evaluate("document.querySelector('.entry-choice[data-goal=competitors]').focus()");
      await enter();
    } else await chooseGoal(goal);
    await waitFor(() => evaluate(`document.querySelector('.entry-choice[data-goal=${goal}]').getAttribute('aria-pressed') === 'true'`), "selected Goal");
    assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal][aria-pressed=true]').length"), 1);
    assert.equal(await state("goal"), goal);
    assert.equal(await state("goalSaved"), false);
    assert.equal(await evaluate("document.querySelector('#entry-save-status').textContent.trim()"), "");
  }
  await chooseGoal("market");
  assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal][aria-pressed=true]').length"), 0);
  await evaluate("document.querySelector('.entry-example-shortcut').click()");
  await waitFor(() => evaluate("document.querySelector('#entryAnswer').value.length > 5 && document.activeElement.id === 'entryAnswer'"), "Goal example fills and focuses note");
  await chooseGoal("opportunity");
  const note = "می‌خواهم تفاوت پیشنهادم با رقبا و فرصت شروع را بهتر بشناسم.";
  await fill("#entryAnswer", note);
  await evaluate("document.querySelector('#entryAnswer').setSelectionRange(document.querySelector('#entryAnswer').value.length,document.querySelector('#entryAnswer').value.length)");
  await enter(8);
  assert.equal(await evaluate("document.querySelector('#entryAnswer').value.endsWith('\\n')"), true);
  await evaluate("document.querySelector('#entryAnswer').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true,isComposing:true}))");
  await delay(100);
  assert.equal(await state("goalSaved"), false);
  await enter();
  await homeAndReturn();
  await waitFor(() => evaluate("document.querySelector('#entry-save-status')?.textContent.includes('هدفت ذخیره شد.')"), "saved Goal acknowledgement");
  await waitFor(() => evaluate(`document.querySelector('#entryAnswer').value === ${JSON.stringify(note)}`), "trimmed saved Goal note");
  for (const [field, value] of Object.entries({idea,customer,market,budget,workspaceName:"نام دستی فضای من",source:"instagram"})) assert.equal(await state(field), value);
  console.log("PASS exclusive/toggleable keyboard choices, example focus, Enter/Shift+Enter and IME guard preserve earlier answers/manual name");

  await evaluate("document.querySelector('.theme-toggle').click()");
  await waitFor(() => evaluate("document.querySelector('.entry-discovery').dataset.theme === 'light'"), "light theme");
  await send("Page.reload");
  await waitForGoal();
  assert.equal(await evaluate("document.querySelector('#entryAnswer').value"), note);
  assert.equal(await evaluate("document.querySelector('.entry-choice[data-goal=opportunity]').getAttribute('aria-pressed')"), "true");
  assert.equal(await evaluate("document.querySelector('.entry-discovery').dataset.theme"), "light");
  await evaluate("document.querySelector('.entry-back').click()");
  await waitForCustomer();
  await evaluate("history.back()");
  await waitForGoal();
  assert.equal(await evaluate("document.querySelector('#entryAnswer').value"), note);
  await evaluate("history.forward()");
  await waitForCustomer();
  await evaluate("document.querySelector('.entry-progress [data-step=idea]').click()");
  await waitForIdea();
  await fill("#entryAnswer", "ایدهٔ ویرایش‌شده برای همان برند پوشاک");
  await enter();
  await waitForCustomer();
  await evaluate("document.querySelector('#entryAnswer').focus()");
  await enter();
  await waitForGoal();
  assert.equal(await evaluate("document.querySelector('#entryAnswer').value"), note);
  assert.equal(await state("goalSaved"), false);
  assert.equal(await state("workspaceName"), "نام دستی فضای من");
  console.log("PASS reload/back/forward/progress preserve drafts and theme; earlier edits invalidate the Goal acknowledgement");

  for (const theme of ["light", "dark"]) {
    if (await evaluate("document.querySelector('.entry-discovery').dataset.theme") !== theme) await evaluate("document.querySelector('.theme-toggle').click()");
    for (const [name,width,height] of [["desktop",1440,1000],["desktop-1280",1280,900],["tablet",768,1024],["mobile",390,844],["landscape",844,390],["narrow",320,740]]) {
      await send("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
      await evaluate("window.scrollTo(0,0)");
      await delay(150);
      const layout = await evaluate(`(() => {
        const root=document.documentElement.getBoundingClientRect(),main=document.querySelector('.entry-discovery').getBoundingClientRect();
        const header=document.querySelector('.entry-header').getBoundingClientRect(),question=document.querySelector('.entry-question').getBoundingClientRect();
        const composer=document.querySelector('.entry-composer').getBoundingClientRect(),center=root.left+document.documentElement.clientWidth/2;
        return {lang:document.documentElement.lang,dir:document.documentElement.dir,
          fits:document.documentElement.scrollWidth<=innerWidth,
          aligned:Math.abs(main.left-root.left)<1&&Math.abs(main.right-root.right)<1&&scrollX===0,
          centered:Math.abs((question.left+question.right)/2-center)<1&&Math.abs((composer.left+composer.right)/2-center)<1,
          separate:header.bottom<=question.top+1&&question.bottom<=composer.top+1,
          fieldsFit:[...document.querySelectorAll('.entry-choice,#entryAnswer')].every(node=>{const r=node.getBoundingClientRect();return r.left>=root.left&&r.right<=root.right}),
          fonts:document.fonts.status==='loaded'};
      })()`);
      assert.deepEqual(layout,{lang:"fa",dir:"rtl",fits:true,aligned:true,centered:true,separate:true,fieldsFit:true,fonts:true},`${theme} ${name}`);
      if (name === "desktop" || name === "mobile") await screenshot(`${theme}-${name}`);
      if (name === "mobile") {
        await evaluate("window.scrollTo(0,document.documentElement.scrollHeight)");
        await delay(100);
        await screenshot(`${theme}-mobile-bottom`);
      }
      console.log(`PASS ${theme} ${width}x${height}: RTL/fonts, centered content and no horizontal overflow or form overlap`);
    }
  }
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  assert.equal(await evaluate("document.querySelector('.entry-question').getAnimations({subtree:true}).every(animation=>animation.playState!=='running')"),true);

  await changeDraftInAnotherTab(port,{customer:"",audience:""});
  await waitForCustomer();
  assert.equal(await state("goalNote"),note);
  await fill("#entryAnswer",customer);
  await evaluate("document.querySelector('.entry-send').click()");
  await waitForGoal();
  await changeDraftInAnotherTab(port,{idea:""});
  await waitForIdea();
  assert.equal(await state("goalNote"),note);
  await evaluate(`localStorage.setItem(${JSON.stringify(store)},'{broken json')`);
  await send("Page.navigate",{url:origin+"/start/goal"});
  await waitForIdea();
  console.log("PASS cross-tab invalidation returns to the first incomplete step without erasing Goal; malformed storage recovers");

  await evaluate(`localStorage.setItem(${JSON.stringify(store)},JSON.stringify({idea:${JSON.stringify(idea)},customer:${JSON.stringify(customer)},audience:'consumer',goal:'unsupported',goalNote:''}))`);
  await send("Page.navigate",{url:origin+"/start/goal"});
  await waitForGoal();
  assert.equal(await evaluate("document.querySelectorAll('.entry-choice[data-goal][aria-pressed=true]').length"),0);
  await evaluate("document.querySelector('.entry-send').click()");
  await waitFor(()=>evaluate("!!document.querySelector('#entryError')?.textContent.trim()"),"unsupported stored Goal requires a valid selection");
  const injected=await send("Page.addScriptToEvaluateOnNewDocument",{source:"Object.defineProperty(Storage.prototype,'getItem',{value(){throw new DOMException('Storage blocked','SecurityError')}});Object.defineProperty(Storage.prototype,'setItem',{value(){throw new DOMException('Storage blocked','SecurityError')}});"});
  await send("Page.reload");
  await waitForIdea();
  await fill("#entryAnswer","ایدهٔ آزمایشی با ذخیره‌سازی مسدود");
  await enter();
  await waitForCustomer();
  await fill("#entryAnswer","مشتری‌های آزمایشی در همین تب");
  await evaluate("document.querySelector('.entry-send').click()");
  await waitForGoal();
  const memoryNote="هدف آزمایشی که در همین تب می‌ماند";
  await chooseGoal("competitors");
  await fill("#entryAnswer",memoryNote);
  await enter();
  await homeAndReturn();
  await waitFor(()=>evaluate("document.querySelector('#entry-save-status')?.textContent.includes('هدفت در این تب ثبت شد.')"),"in-memory Goal save");
  assert.equal(await evaluate("document.querySelector('.entry-footer-note').textContent.includes('فقط در این تب')"),true);
  await evaluate("document.querySelector('.entry-back').click()");
  await waitForCustomer();
  await evaluate("document.querySelector('.entry-send').click()");
  await waitForGoal();
  assert.equal(await evaluate("document.querySelector('#entryAnswer').value"),memoryNote);
  assert.equal(await evaluate("document.querySelector('.entry-choice[data-goal=competitors]').getAttribute('aria-pressed')"),"true");
  await send("Page.removeScriptToEvaluateOnNewDocument",{identifier:injected.identifier});
  assert.deepEqual(pageErrors,[],"no uncaught browser exceptions");
  console.log("PASS unsupported Goal cannot save; blocked storage retains all three steps during navigation; no browser exceptions");

  if (process.env.REFERENCE_ORIGIN) {
    const referenceOrigin=new URL(process.env.REFERENCE_ORIGIN).origin;
    await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:referenceOrigin+"/#/start/idea"});
    await waitFor(()=>evaluate("!!document.querySelector('.entry-discovery')&&!!document.querySelector('#entryAnswer')"),"read-only reference Idea");
    await fill("#entryAnswer","ایدهٔ مرجع برای مشاهدهٔ هدف بررسی");
    await enter();
    await waitFor(()=>evaluate("!!document.querySelector('#entryMarket')"),"read-only reference Customer");
    await fill("#entryAnswer","مشتری‌های مرجع برای مرور هدف");
    await enter();
    await waitFor(()=>evaluate("document.querySelectorAll('[data-entry-key=goal]').length===3"),"read-only reference Goal");
    await evaluate("document.fonts.ready.then(()=>true)");
    await delay(300);
    await screenshot("reference-dark-desktop");
    await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await evaluate("window.scrollTo(0,0)");
    await delay(150);
    await screenshot("reference-dark-mobile");
    await evaluate("window.scrollTo(0,document.documentElement.scrollHeight)");
    await delay(100);
    await screenshot("reference-dark-mobile-bottom");
    console.log("Captured read-only reference Goal at desktop/mobile for visual comparison");
  }
  console.log("Screenshots:",artifacts);
} catch (error) {
  if (socket?.readyState===WebSocket.OPEN) {
    console.error("Browser state:",await evaluate("({url:location.href,ready:document.readyState,theme:document.querySelector('.entry-discovery')?.dataset.theme,errors:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),statuses:[...document.querySelectorAll('[role=status]')].map(node=>node.textContent)})").catch(()=>null));
    await screenshot("failure").catch(()=>{});
  }
  console.error("Browser exceptions:",pageErrors);
  console.error("Artifacts:",artifacts);
  throw error;
} finally {
  if (socket?.readyState===WebSocket.OPEN) {
    await send("Browser.close").catch(()=>{});
    socket.close();
  }
  chrome.kill();
}
