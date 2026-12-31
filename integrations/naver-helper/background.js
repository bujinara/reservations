// 대시보드에서 버튼을 누르거나 정해진 시각이 되었을 때만 네이버 예약자관리 목록을 열어 읽는다.
// 읽은 내용은 저장하지 않고 대시보드로 넘긴다. 저장하는 것은 지점 번호뿐이다.
importScripts("catch.js"); // 캐치테이블
const LIST = "https://partner.booking.naver.com/bizes/";
const WINDOW_DAYS = 31, MAX_WINDOWS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let running = false;

// 예약자관리 화면을 한 번 열면 그 지점을 기억한다.
let saving = Promise.resolve();
chrome.tabs.onUpdated.addListener((_id, _change, tab) => {
  const biz = tab.url?.startsWith(LIST) && tab.url.slice(LIST.length).match(/^(\d+)\/booking-list-view/)?.[1];
  if (!biz) return;
  // 여러 지점을 잇달아 열어도 서로 덮어쓰지 않게 차례로 저장한다.
  saving = saving.then(async () => {
    const { bizIds = [] } = await chrome.storage.local.get("bizIds");
    if (!bizIds.includes(biz)) await chrome.storage.local.set({ bizIds: [...bizIds, biz] });
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // 뒤쪽 탭은 크롬이 시계를 1초 단위로 늦추므로, 기다리는 시간은 여기서 재어 준다.
  if (msg?.type === "sleep") { setTimeout(() => reply(true), Math.min(2000, Number(msg.ms) || 0)); return true; }
  // 자동 채우기를 위해 크롬이 메모리를 아끼려고 대시보드 탭을 끄지 않게 한다.
  if (msg?.type === "hello" && sender.tab) { chrome.tabs.update(sender.tab.id, { autoDiscardable: false }).catch(() => {}); return; }
  if (!["read", "read-catch"].includes(msg?.type) || !sender.tab) return;
  if (running) { reply({ error: "busy" }); return; }
  running = true;
  const alive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000); // 읽는 동안 크롬이 도우미를 재우지 않게 함
  (msg.type === "read" ? readAll(sender.tab, msg.days, msg.quiet) : readCatch(sender.tab, msg.plan, msg.quiet)).catch((e) => ({ error: "failed", detail: String(e?.message || e) })).then((r) => { running = false; clearInterval(alive); reply(r); });
  return true;
});

function listUrl(biz, index) {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const from = index * WINDOW_DAYS;
  return `${LIST}${biz}/booking-list-view?dateDropdownType=MONTH&startDateTime=${day(from)}&endDateTime=${day(from + WINDOW_DAYS - 1)}&dateFilter=USEDATE&searchValueCode=USER_NAME`;
}

// quiet: 정해진 시각에 저절로 읽는 경우. 직원이 쓰는 화면을 가리지 않게 어떤 탭도 앞으로 띄우지 않는다.
async function readAll(home, days, quiet) {
  const { bizIds = [] } = await chrome.storage.local.get("bizIds");
  if (!bizIds.length) return { error: "no-biz" };
  const windows = Math.min(MAX_WINDOWS, Math.floor(Math.max(0, days) / WINDOW_DAYS) + 1), pages = [];
  const { maskedTab } = await chrome.storage.session.get("maskedTab");
  let tab = maskedTab && (await chrome.tabs.get(maskedTab).catch(() => null)), reuse = !quiet && Boolean(tab?.url?.startsWith(LIST)), shown = false;
  if (!reuse) tab = null;
  if (!quiet) await chrome.storage.session.remove("maskedTab");
  const reuseBiz = reuse && tab.url.slice(LIST.length).match(/^\d+/)[0];
  const order = reuse ? [reuseBiz, ...bizIds.filter((b) => b !== reuseBiz)] : bizIds;
  for (const biz of order) {
    for (let i = 0; i < windows; i++) {
      const url = listUrl(biz, i);
      // 직원이 방금 개인정보 조회를 켠 탭은 새로 열지 않고 그대로 읽는다.
      if (reuse) reuse = false;
      else if (tab) await chrome.tabs.update(tab.id, { url });
      else tab = await chrome.tabs.create({ url, active: false, windowId: home.windowId, index: home.index + 1 });
      let page = await readTab(tab.id);
      // 뒤쪽 탭에서 끝까지 읽지 못했을 때만 앞에 띄워 다시 읽는다.
      if (!shown && !quiet && (page.error === "empty" || page.total > page.count)) {
        shown = true;
        await chrome.tabs.update(tab.id, { active: true });
        page = await readTab(tab.id);
      }
      if (page.error) {
        if (quiet) { await chrome.tabs.remove(tab.id).catch(() => {}); return { error: page.error, pages }; }
        if (page.error !== "closed") await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
        // 로그인이나 개인정보 조회는 사람이 직접 해야 하므로 탭을 열어 둔다.
        if (page.error === "masked") await chrome.storage.session.set({ maskedTab: tab.id });
        return { error: page.error, pages };
      }
      pages.push(page);
    }
  }
  await chrome.tabs.remove(tab.id).catch(() => {});
  if (shown) await chrome.tabs.update(home.id, { active: true }).catch(() => {});
  return { pages, shown, branches: order.length };
}

async function readTab(tabId) {
  await sleep(700);
  let tab;
  for (let i = 0; i < 60; i++) {
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return { error: "closed" };
    if (tab.status === "complete") break;
    await sleep(500);
  }
  if (!tab.url?.startsWith(LIST)) return { error: "login" };
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: readList }).catch(() => []);
  if (res?.result && res.result.error !== "empty") return res.result;
  // 읽는 도중 로그인 화면으로 넘어갔는지 확인
  tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return { error: "closed" };
  return { error: tab.url?.startsWith(LIST) ? "empty" : "login" };
}

// 네이버 화면 안에서 실행된다. 목록을 아래로 내리며 보이는 글자를 모은다.
async function readList() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), ids = new Set(), rows = new Map(), parts = [], end = Date.now() + 45000;
  const grab = () => {
    const sel = getSelection(); sel.selectAllChildren(document.body); const text = sel.toString(); sel.removeAllRanges();
    const before = ids.size;
    text.split(/\s+/).filter((v) => /^[1-9]\d{8,10}$/.test(v)).forEach((v) => ids.add(v));
    if (ids.size > before) { parts.push(text); inspectRows(); }
    return text;
  };
  // 상태(확정·취소) 버튼 오른쪽 위에 작은 쿠폰 아이콘이 있는지 화면 위치로 찾는다.
  const STATUS = /^(확정대기|확정|취소|신청|대기|이용완료|완료|노쇼|변경)$/;
  const inspectRows = () => {
    const leaves = [...document.body.querySelectorAll("*")].filter((el) => !["SCRIPT", "STYLE"].includes(el.tagName) && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
    const own = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
    const box = (el) => { const r = el.getBoundingClientRect(); return { el, r, y: r.top + r.height / 2 }; };
    const badges = leaves.filter((el) => STATUS.test(own(el))).map(box).filter((b) => b.r.width);
    for (const id of leaves.filter((el) => /^[1-9]\d{8,10}$/.test(own(el))).map(box)) {
      const key = own(id.el);
      if (rows.has(key) || !id.r.width) continue;
      const badge = badges.filter((b) => b.r.left < id.r.left && Math.abs(b.y - id.y) < 25).sort((a, b) => Math.abs(a.y - id.y) - Math.abs(b.y - id.y))[0];
      if (!badge) continue;
      let cell = badge.el;
      for (let i = 0; i < 4 && cell.parentElement && !cell.parentElement.contains(id.el) && cell.parentElement.getBoundingClientRect().height <= 130; i++) cell = cell.parentElement;
      rows.set(key, { coupon: hasIcon(cell, badge), el: id.el, cell });
    }
  };
  const hasIcon = (cell, badge) => {
    const near = (r) => { const x = r.left + r.width / 2, y = r.top + r.height / 2; return r.width >= 7 && r.width <= 26 && r.height >= 7 && r.height <= 26 && x > badge.r.left + badge.r.width / 2 && x < badge.r.right + 26 && y > badge.r.top - 22 && y < badge.r.top + 7; };
    for (const el of [cell, ...cell.querySelectorAll("*")]) {
      const label = [el.getAttribute("class"), el.getAttribute("alt"), el.getAttribute("title"), el.getAttribute("aria-label"), el.getAttribute("src"), el.getAttribute("href")].join(" ");
      if (/coupon|쿠폰/i.test(label)) return true;
      const st = getComputedStyle(el), paint = (s) => s.backgroundImage !== "none" || (s.maskImage || "none") !== "none";
      if (!el.contains(badge.el) && near(el.getBoundingClientRect()) && (/^(svg|img|canvas)$/i.test(el.tagName) || paint(st))) return true;
      for (const p of ["::before", "::after"]) {
        const s = getComputedStyle(el, p), w = parseFloat(s.width);
        if (s.content !== "none" && s.content !== "normal" && el.contains(badge.el) && paint(s) && w >= 7 && w <= 26 && s.position === "absolute") return true;
      }
    }
    return false;
  };
  // 화면이 예상과 다를 때 살펴볼 수 있게, 글자를 모두 가린 구조만 남긴다.
  const outline = (el) => {
    const hide = (v) => v.replace(/방문자|쿠폰|확정|취소|예약자/g, (w) => `\u0001${"방문자 쿠폰 확정 취소 예약자".split(" ").indexOf(w)}\u0002`).replace(/[^\s\u0001\u0002<>:(),.\-+]/g, (c, i, all) => (all[i - 1] === "\u0001" && all[i + 1] === "\u0002" ? c : /\d/.test(c) ? "0" : "가")).replace(/\u0001(\d)\u0002/g, (_, i) => "방문자 쿠폰 확정 취소 예약자".split(" ")[i]);
    const copy = el.cloneNode(true), all = [copy, ...copy.querySelectorAll("*")];
    for (const n of all) {
      for (const a of [...n.attributes]) if (!["class", "style", "d", "viewBox", "width", "height"].includes(a.name)) n.setAttribute(a.name, hide(a.value));
      for (const t of n.childNodes) if (t.nodeType === 3) t.data = hide(t.data); else if (t.nodeType === 8) t.data = "";
    }
    return copy.outerHTML.slice(0, 9000);
  };
  const totalOf = (text) => { const m = text.match(/(?:^|\s)([\d,]+)\s*건(?:\s|$)/); return m ? Number(m[1].replace(/,/g, "")) : null; };
  let total = null, idle = 0, seenAt = 0;
  const start = Date.now();
  while (Date.now() < end) {
    const before = ids.size, text = grab();
    total = totalOf(text) ?? total;
    if (ids.size && !seenAt) seenAt = Date.now();
    if (total && ids.size >= total) break;
    // 처음에는 목록이 나타날 때까지 최대 15초 기다린다.
    if (!ids.size) { if (Date.now() - start > (total === 0 ? 5000 : 15000)) break; await wait(400); continue; }
    let moved = false;
    for (const el of [document.scrollingElement, ...document.querySelectorAll("div,section,main,ul,tbody")]) {
      if (!el || el.scrollHeight <= el.clientHeight + 4 || (el !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(el).overflowY))) continue;
      const y = el.scrollTop; el.scrollTop = y + el.clientHeight * 0.8; if (el.scrollTop > y) moved = true;
      if (document.hidden) (el === document.scrollingElement ? document : el).dispatchEvent(new Event("scroll")); // 뒤쪽 탭에서는 스크롤 신호가 늦게 옴
    }
    idle = ids.size > before || moved ? 0 : idle + 1;
    if (idle >= (document.hidden ? 5 : 8)) break;
    await wait(350);
  }
  const text = parts.join("\n");
  if (ids.size && !/\d{3,4}-\d{4}\s+\d{9,11}/.test(text) && /\*{2,}/.test(text)) return { error: "masked" };
  if (!ids.size && total !== 0) return { error: "empty" };
  let coupons = [...rows].filter(([, r]) => r.coupon).map(([id]) => id);
  if (coupons.length >= 10 && coupons.length === rows.size) coupons = []; // 모든 줄에 있으면 쿠폰이 아닌 장식으로 본다
  const live = [...rows].filter(([, r]) => r.el.isConnected), picked = [live.find(([, r]) => r.coupon), live.find(([, r]) => !r.coupon), live.find(([, r]) => { let n = r.el; for (let i = 0; i < 6 && n; i++, n = n.parentElement) if (n.textContent.length < 600 && /방문자/.test(n.textContent)) return true; })];
  const samples = [...new Set(picked.filter(Boolean).map(([, r]) => { let n = r.el; while (n.parentElement && !n.contains(r.cell) && n.parentElement.getBoundingClientRect().height <= 220) n = n.parentElement; return (n.contains(r.cell) ? "" : outline(r.cell) + "\n") + outline(n); }))];
  return { text, total, count: ids.size, coupons, samples };
}
