// Home browser behavior checks using installed Chrome/CDP; no browser-test dependency.
// Test credentials stay in memory; profiles/screenshots stay in the OS temp directory.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const artifacts = await mkdtemp(path.join(tmpdir(), "nama-analyze-home-"));
const profile = path.join(artifacts, "chrome-profile");
const origin = new URL(process.env.APP_ORIGIN ?? "http://localhost:3000/").origin;
const store = "nama-analyze-entry-v1";
const email = `nama-home-${Date.now().toString(36)}@example.test`;
const password = randomBytes(24).toString("base64url") + "!9aZ";
const chrome = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", "--disable-gpu", "--no-proxy-server", "--no-first-run", "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { windowsHide: true, stdio: "ignore" });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pending = new Map();
const pageErrors = [];
const requests = [];
let sequence = 0;
let socket;
let launchError;
let homeMode = "hold";
let held = [];
chrome.on("error", (error) => { launchError = error; });
const redact = (value) => String(value).replaceAll(password, "[redacted]").replace(/#token=[A-Za-z0-9_-]+/g, "#token=[redacted]");

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve(value) { clearTimeout(timer); resolve(value); }, reject(error) { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(redact(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
  return result.result.value;
}
async function waitFor(fn, label) {
  for (let index = 0; index < 300; index++) {
    if (launchError) throw launchError;
    const value = await fn();
    if (value) return value;
    await delay(125);
  }
  throw new Error(`Timed out: ${label}`);
}
async function waitHome(cards = true) {
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/,'') === '/workspace/home' && !!document.querySelector('.ws-app')"), "Home route");
  if (cards) await waitFor(() => evaluate("document.querySelectorAll('#featured-results .catalog-card').length === 3"), "three featured records");
  await evaluate("document.fonts.ready.then(() => true)");
}
async function fill(selector, value) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus();document.querySelector(${JSON.stringify(selector)}).select()`);
  await send("Input.insertText", { text: value });
  await waitFor(() => evaluate(`document.querySelector(${JSON.stringify(selector)}).value === ${JSON.stringify(value)}`), "field input");
}
async function press(key, code, number, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers, windowsVirtualKeyCode: number, nativeVirtualKeyCode: number, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: number });
}
async function screenshot(name) {
  const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  await writeFile(path.join(artifacts, `${name}.png`), Buffer.from(result.data, "base64"));
}
async function intercept(requestId) {
  try {
    if (homeMode === "hold") { held.push(requestId); return; }
    if (homeMode === "pass") { await send("Fetch.continueRequest", { requestId }); return; }
    const empty = homeMode === "empty";
    await send("Fetch.fulfillRequest", { requestId, responseCode: empty ? 200 : 503,
      responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Cache-Control", value: "no-store" }],
      body: Buffer.from(JSON.stringify(empty ? { source_kind: "demo", label: "داده‌های نمایشی", selection_index: 4, available_record_counts: { ads: 0, products: 0, shops: 0 }, featured_ads: [], featured_products: [], featured_shops: [] } : { detail: "Temporarily unavailable" })).toString("base64"),
    });
  } catch (error) {
    if (!/Invalid InterceptionId|Invalid state|interception/i.test(error.message)) throw error;
  }
}
async function closeDialog() {
  await evaluate("document.querySelector('.ws-dialog[open] [aria-label=\"بستن پنجره\"]').click()");
  await waitFor(() => evaluate("!document.querySelector('.ws-dialog[open]')"), "dialog closes");
}
async function openProfile() {
  await evaluate("document.querySelector('.ws-sidebar .ws-profile-button').click()");
  await waitFor(() => evaluate("!!document.querySelector('.ws-dialog[open] .project-panel')"), "project profile dialog");
}
async function api(pathname, method = "GET", body) {
  return evaluate(`(async()=>{
    const headers={};
    if(${JSON.stringify(method)}!=='GET'){const response=await fetch('/api/v1/auth/csrf/',{credentials:'same-origin',cache:'no-store'});const value=await response.json();headers['X-CSRFToken']=value.csrfToken;headers['Content-Type']='application/json';}
    const response=await fetch('/api/v1/'+${JSON.stringify(pathname)},{method:${JSON.stringify(method)},credentials:'same-origin',cache:'no-store',headers,...(${body === undefined ? "undefined" : JSON.stringify(body)}?{body:JSON.stringify(${body === undefined ? "undefined" : JSON.stringify(body)})}:{})});
    return {status:response.status,data:response.status===204?null:await response.json()};
  })()`);
}
async function createTestUser() {
  const script = "import json,sys; from django.contrib.auth import get_user_model; from django.utils import timezone; p=json.load(sys.stdin); u=get_user_model().objects.create_user(username=p['username'],email=p['email'],password=p['password'],first_name='Home Browser',is_active=True,email_verified_at=timezone.now()); print('HOME_TEST_ACCOUNT_READY')";
  await new Promise((resolve, reject) => {
    const child = spawn("docker", ["compose", "exec", "-T", "backend", "python", "manage.py", "shell", "-c", script], { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (value) => { output += value.toString(); });
    child.stderr.on("data", () => {});
    child.on("error", () => reject(new Error("Could not create the isolated browser test account.")));
    child.on("close", (code) => code === 0 && output.includes("HOME_TEST_ACCOUNT_READY") ? resolve() : reject(new Error("Could not create the isolated browser test account.")));
    child.stdin.end(JSON.stringify({ username: email.split("@")[0], email, password }));
  });
}

try {
  const port = await waitFor(async () => { try { return (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; } catch { return false; } }, "Chrome startup");
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find((page) => page.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const callback = pending.get(message.id); if (!callback) return; pending.delete(message.id);
      if (message.error) callback.reject(new Error(message.error.message)); else callback.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") pageErrors.push(redact(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text));
    else if (message.method === "Fetch.requestPaused") void intercept(message.params.requestId).catch((error) => pageErrors.push(redact(error.message)));
    else if (message.method === "Network.requestWillBeSent") { const url = new URL(message.params.request.url); if (url.pathname.startsWith("/api/v1/")) requests.push({ path: url.pathname, query: url.search, method: message.params.request.method }); }
  });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Page.bringToFront");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: origin + "/" });
  await waitFor(() => evaluate("!!document.querySelector('.solar-portal')"), "same-origin entry");
  await evaluate(`localStorage.setItem(${JSON.stringify(store)},JSON.stringify({theme:'dark'}))`);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/v1/home/*", requestStage: "Request" }] });
  await send("Page.navigate", { url: origin + "/workspace/home/" });
  await waitHome(false);
  await waitFor(() => held.length > 0 && evaluate("!!document.querySelector('#featured-results .ws-loading')"), "Home data loading");
  assert.equal(await evaluate("document.querySelector('#heroQuestion').disabled"), false);
  homeMode = "pass";
  for (const id of held.splice(0)) await intercept(id);
  await waitHome();
  assert.equal(await evaluate("document.querySelector('.ws-app').dataset.theme"), "light");
  assert.equal(await evaluate("document.querySelector('.ws-demo-badge').textContent.includes('نمایشی')"), true);
  const demo = await api("home/");
  assert.equal(demo.status, 200);
  assert.deepEqual(demo.data.available_record_counts, { ads: 10, products: 8, shops: 6 });
  for (const kind of ["ads", "products", "shops"]) assert.equal(demo.data[`featured_${kind}`].length, 3);
  console.log("PASS direct demo Home loads database records and keeps entry/workspace themes separate");

  for (const kind of ["products", "shops", "ads"]) {
    await evaluate(`document.querySelector('.ws-tab[data-kind=${kind}]').click()`);
    await waitFor(() => evaluate(`document.querySelectorAll('#featured-results .catalog-card[data-card=${kind}]').length===3`), `${kind} tab`);
  }
  const first = await evaluate("document.querySelector('#featured-results .catalog-card').dataset.recordId");
  await evaluate("document.querySelector('.ws-selection[data-index=\"0\"]').click()");
  await waitFor(() => evaluate(`!!document.querySelector('#featured-results .catalog-card') && document.querySelector('#featured-results .catalog-card').dataset.recordId!==${JSON.stringify(first)}`), "selection changes featured data");
  assert.equal(requests.some((item) => item.path === "/api/v1/home/" && item.query.includes("selection_index=0")), true);
  assert.equal(await evaluate("document.querySelectorAll('.ws-selection').length"), 10);
  assert.equal(await evaluate("document.querySelector('.ws-selections').textContent.includes('امروز')"), false);
  await evaluate("document.querySelector('#featured-results .catalog-cover').click()");
  await waitFor(() => evaluate("!!document.querySelector('.ws-dialog[open] .ws-detail h3')"), "database detail");
  assert.equal(await evaluate("document.querySelector('.ws-detail').textContent.includes('در دسترس نیست')"), true);
  assert.equal(await evaluate("!!document.querySelector('.ws-detail .catalog-media[role=img]')"), true);
  await press("Escape", "Escape", 27);
  await waitFor(() => evaluate("!document.querySelector('.ws-dialog[open]')"), "Escape closes detail");
  await evaluate("document.querySelector('.ws-sidebar [data-nav=ads]').click()");
  await waitFor(() => evaluate("document.querySelectorAll('.ws-dialog[open] .catalog-card').length===10"), "all demo ads");
  await fill("#collectionSearch", "NAMA-no-matching-result-9000");
  await evaluate("document.querySelector('.ws-collection-search button').click()");
  await waitFor(() => evaluate("!!document.querySelector('.ws-dialog[open] .ws-empty')"), "real catalog search empty result");
  await closeDialog();
  await openProfile();
  assert.equal(await evaluate("!!document.querySelector('.project-login')"), true);
  assert.equal(await evaluate("document.querySelector('.project-state').textContent.includes('تکمیل نشده')"), true);
  await closeDialog();
  console.log("PASS feature tabs/selections, details, real catalog search and anonymous profile behavior");

  for (const theme of ["light", "dark"]) {
    if (await evaluate("document.querySelector('.ws-app').dataset.theme") !== theme) await evaluate("document.querySelector('.ws-theme-toggle').click()");
    for (const [name, width, height] of [["desktop",1440,1000],["desktop-1280",1280,900],["tablet",768,1024],["mobile",390,844],["narrow",320,740]]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await evaluate("window.scrollTo(0,0)"); await delay(200);
      const layout = await evaluate(`(() => { const main=document.querySelector('.ws-main').getBoundingClientRect(),side=document.querySelector('.ws-sidebar').getBoundingClientRect();return {lang:document.documentElement.lang,dir:document.documentElement.dir,fits:document.documentElement.scrollWidth<=innerWidth,sidebarCorrect:innerWidth<=760?getComputedStyle(document.querySelector('.ws-sidebar')).display==='none':side.width===248&&side.left>=main.right-1,fonts:document.fonts.status==='loaded'};})()`);
      assert.deepEqual(layout,{lang:"fa",dir:"rtl",fits:true,sidebarCorrect:true,fonts:true},`${theme} ${width}`);
      if (name === "desktop" || name === "mobile") { await screenshot(`${theme}-${name}`); await evaluate("document.querySelector('#home-featured').scrollIntoView()"); await delay(150); await screenshot(`${theme}-${name}-cards`); }
    }
  }
  await send("Emulation.setDeviceMetricsOverride", { width:390,height:844,deviceScaleFactor:1,mobile:false });
  await evaluate("window.scrollTo(0,0);document.querySelector('.ws-menu-toggle').click()");
  await waitFor(() => evaluate("!!document.querySelector('.ws-mobile-nav[open]')"), "mobile drawer opens");
  await press("Escape", "Escape", 27);
  await waitFor(() => evaluate("!document.querySelector('.ws-mobile-nav[open]')"), "mobile Escape closes drawer");
  assert.equal(await evaluate("document.activeElement.classList.contains('ws-menu-toggle')"), true, "drawer restores keyboard focus");
  await send("Page.reload"); await waitHome();
  assert.equal(await evaluate("document.querySelector('.ws-app').dataset.theme"), "dark");
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(store)})).theme`), "dark");
  await send("Emulation.setDeviceMetricsOverride", { width:1440,height:1000,deviceScaleFactor:1,mobile:false });
  console.log("PASS independent dark/light themes, RTL layout/sidebar, mobile drawer and keyboard focus");

  homeMode = "error"; await send("Page.reload"); await waitHome(false);
  await waitFor(() => evaluate("!!document.querySelector('.ws-home-error .ws-error')"), "Home API failure");
  await screenshot("api-error"); homeMode = "pass";
  await evaluate("document.querySelector('.ws-home-error button').click()"); await waitHome();
  homeMode = "empty"; await send("Page.reload"); await waitHome(false);
  await waitFor(() => evaluate("!!document.querySelector('#featured-results .ws-empty')"), "Home empty state");
  homeMode = "pass"; await send("Page.reload"); await waitHome();
  console.log("PASS Home API loading, failure/retry and empty states");

  await createTestUser();
  const login = await api("auth/login/", "POST", { email, password });
  assert.equal(login.status, 200, "isolated verified account logs in");
  const idea = "پروژهٔ واقعی مرورگر برای پوشاک ساده";
  const note = "شناخت رقبا و پیدا کردن یک پیشنهاد متفاوت";
  await evaluate(`localStorage.setItem(${JSON.stringify(store)},JSON.stringify({theme:'dark',idea:${JSON.stringify(idea)},customer:'مشتری‌های پوشاک باکیفیت',audience:'consumer',market:'تهران',budget:'هنوز مشخص نیست',goal:'competitors',goalNote:${JSON.stringify(note)},completed:true,workspaceName:'نام اولیهٔ پروژه'}))`);
  await send("Page.reload"); await waitHome(); await openProfile();
  await waitFor(() => evaluate("!!document.querySelector('.project-state--saved') && !!document.querySelector('.project-brief')"), "owned completed brief saves");
  let owned = await api("workspaces/");
  assert.equal(owned.status, 200); assert.equal(owned.data.length, 1);
  const workspaceId = owned.data[0].id;
  assert.equal((await api(`workspaces/${workspaceId}/brief/`)).data.idea, idea);
  const manualName = "نام دستی که باید باقی بماند";
  await fill("#project-name", manualName);
  await evaluate("document.querySelector('.project-name-form button').click()");
  await waitFor(() => evaluate("!!document.querySelector('.project-success')"), "manual name saves");
  const serverNote = "توضیح تازهٔ پروژه که مستقیماً در سرور ذخیره شده است";
  assert.equal((await api(`workspaces/${workspaceId}/brief/`, "PATCH", { goal_note: serverNote })).status, 200);
  const uploads = requests.filter((item) => item.path === "/api/v1/workspaces/onboarding/" && item.method === "POST").length;
  await send("Page.reload"); await waitHome(); await openProfile();
  await waitFor(() => evaluate(`document.querySelector('.project-state--saved') && document.querySelector('#project-name')?.value === ${JSON.stringify(manualName)} && document.querySelector('.project-brief')?.textContent.includes(${JSON.stringify(serverNote)})`), "server edits/manual name survive repeat synchronization");
  assert.equal(requests.filter((item) => item.path === "/api/v1/workspaces/onboarding/" && item.method === "POST").length, uploads, "unchanged successful draft performs no repeat upload");
  owned = await api("workspaces/"); assert.equal(owned.data.length, 1); assert.equal(owned.data[0].id, workspaceId);
  await evaluate("[...document.querySelectorAll('.project-edit-links button')].find(button=>button.textContent.includes('هدف')).click()");
  await waitFor(() => evaluate("location.pathname.replace(/\\/$/,'')==='/start/goal' && !!document.querySelector('#entryAnswer')"), "owned brief edit restores Goal");
  const changedNote = "هدف ویرایش‌شدهٔ پروژه در حساب خودم";
  await fill("#entryAnswer", changedNote); await press("Enter", "Enter", 13); await waitHome(); await openProfile();
  await waitFor(() => evaluate(`document.querySelector('.project-state--saved') && document.querySelector('.project-brief').textContent.includes(${JSON.stringify(changedNote)})`), "edited brief synchronizes");
  owned = await api("workspaces/"); assert.equal(owned.data.length, 1); assert.equal(owned.data[0].name, manualName);
  await closeDialog();
  await waitFor(() => evaluate("!!document.querySelector('#featured-results .catalog-save')"), "bookmark action");
  const recordId = await evaluate("document.querySelector('#featured-results .catalog-card').dataset.recordId");
  await evaluate("document.querySelector('#featured-results .catalog-save').click()");
  await waitFor(() => evaluate("document.querySelector('#featured-results .catalog-save').getAttribute('aria-pressed')==='true'"), "bookmark persisted");
  const saved = await api(`workspaces/${workspaceId}/saved/ads/`);
  assert.equal(saved.data.count, 1); assert.equal(saved.data.results[0].target_id, recordId);
  await evaluate("document.querySelector('.ws-sidebar [data-nav=saved]').click()");
  await waitFor(() => evaluate("document.querySelectorAll('.ws-dialog[open] .catalog-card').length===1"), "saved dialog reads owned bookmarks");
  await evaluate("document.querySelector('.ws-dialog[open] .catalog-save').click()");
  await waitFor(() => evaluate("!!document.querySelector('.ws-dialog[open] .ws-empty')"), "bookmark removal updates empty state");
  await closeDialog();
  assert.equal((await api("auth/logout/", "POST", {})).status, 204);
  await send("Page.reload"); await waitHome(); await openProfile();
  assert.equal(await evaluate("!!document.querySelector('.project-login') && !document.querySelector('.project-brief')"), true, "logged-out profile hides account-owned local draft");
  assert.equal(await evaluate(`document.querySelector('.project-panel').textContent.includes(${JSON.stringify(changedNote)})`), false);
  assert.equal(await evaluate(`document.querySelector('#project-name').value === ${JSON.stringify(manualName)}`), false);
  assert.equal((await api(`workspaces/${workspaceId}/saved/ads/`)).status, 403, "logged-out client cannot read owned bookmarks");
  await closeDialog();
  assert.deepEqual(pageErrors, [], "no uncaught browser exceptions");
  console.log("PASS owned project upload/retry, manual name, edit recovery and saved-item persistence");

  if (process.env.REFERENCE_ORIGIN) {
    await send("Page.navigate", { url: new URL(process.env.REFERENCE_ORIGIN).origin + "/#/workspace/home" });
    await waitFor(() => evaluate("!!document.querySelector('.home-hero')"), "read-only reference Home");
    await evaluate("document.fonts.ready.then(()=>true)"); await delay(200); await screenshot("reference-desktop");
    await send("Emulation.setDeviceMetricsOverride", { width:390,height:844,deviceScaleFactor:1,mobile:false });
    await evaluate("window.scrollTo(0,0)"); await delay(150); await screenshot("reference-mobile");
  }
  console.log("Screenshots:", artifacts);
} catch (error) {
  if (socket?.readyState === WebSocket.OPEN) {
    console.error("Browser state:", await evaluate("({route:location.origin+location.pathname,ready:document.readyState,theme:document.querySelector('.ws-app')?.dataset.theme,errors:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),dialogs:[...document.querySelectorAll('dialog[open]')].map(node=>node.getAttribute('aria-label')||node.querySelector('h2')?.textContent)})").catch(() => null));
    await screenshot("failure").catch(() => {});
  }
  console.error("Browser exceptions:", pageErrors.map(redact)); console.error("Artifacts:", artifacts);
  throw new Error(redact(error.message));
} finally {
  if (socket?.readyState === WebSocket.OPEN) { await send("Browser.close").catch(() => {}); socket.close(); }
  chrome.kill();
}
