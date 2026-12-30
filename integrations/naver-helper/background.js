// 대시보드에서 버튼을 눌렀을 때만 네이버 예약자관리 목록을 열어 읽는다.
// 읽은 내용은 저장하지 않고 대시보드로 넘긴다. 저장하는 것은 지점 번호뿐이다.
const LIST = "https://partner.booking.naver.com/bizes/";
const WINDOW_DAYS = 31, MAX_WINDOWS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let running = false;

// 예약자관리 화면을 한 번 열면 그 지점을 기억한다.
chrome.tabs.onUpdated.addListener(async (_id, _change, tab) => {
  const biz = tab.url?.startsWith(LIST) && tab.url.slice(LIST.length).match(/^(\d+)\/booking-list-view/)?.[1];
  if (!biz) return;
  const { bizIds = [] } = await chrome.storage.local.get("bizIds");
  if (!bizIds.includes(biz)) await chrome.storage.local.set({ bizIds: [...bizIds, biz] });
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "read" || !sender.tab) return;
  if (running) { reply({ error: "busy" }); return; }
  running = true;
  const alive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000); // 읽는 동안 크롬이 도우미를 재우지 않게 함
  readAll(sender.tab, msg.days).catch((e) => ({ error: "failed", detail: String(e?.message || e) })).then((r) => { running = false; clearInterval(alive); reply(r); });
  return true;
});

function listUrl(biz, index) {
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const from = index * WINDOW_DAYS;
  return `${LIST}${biz}/booking-list-view?dateDropdownType=MONTH&startDateTime=${day(from)}&endDateTime=${day(from + WINDOW_DAYS - 1)}&dateFilter=USEDATE&searchValueCode=USER_NAME`;
}

async function readAll(home, days) {
  const { bizIds = [] } = await chrome.storage.local.get("bizIds");
  if (!bizIds.length) return { error: "no-biz" };
  const windows = Math.min(MAX_WINDOWS, Math.floor(Math.max(0, days) / WINDOW_DAYS) + 1), pages = [];
  const { maskedTab } = await chrome.storage.session.get("maskedTab");
  let tab = maskedTab && (await chrome.tabs.get(maskedTab).catch(() => null)), reuse = Boolean(tab?.url?.startsWith(LIST)), shown = false;
  if (!reuse) tab = null;
  await chrome.storage.session.remove("maskedTab");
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
      if (!shown && (page.error === "empty" || page.total > page.count)) {
        shown = true;
        await chrome.tabs.update(tab.id, { active: true });
        page = await readTab(tab.id);
      }
      if (page.error) {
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
  return { pages, shown };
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
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), ids = new Set(), parts = [], end = Date.now() + 45000;
  const grab = () => {
    const sel = getSelection(); sel.selectAllChildren(document.body); const text = sel.toString(); sel.removeAllRanges();
    const before = ids.size;
    text.split(/\s+/).filter((v) => /^[1-9]\d{8,10}$/.test(v)).forEach((v) => ids.add(v));
    if (ids.size > before) parts.push(text);
    return text;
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
  return { text, total, count: ids.size };
}
