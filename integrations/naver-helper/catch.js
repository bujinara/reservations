// 캐치테이블 예약 목록을 지점·날짜별로 열어 읽는다. 매장 선택 말고는 아무것도 누르지 않으며, 읽은 내용은 저장하지 않는다.
const CATCH = "https://manager.catchtable.co.kr/";
const CATCH_TABS = 3;
const ymd = (date) => date.replace(/-/g, "");

async function readCatch(home, plan, quiet) {
  const jobs = plan.filter((p) => p.dates?.length), failed = [], tabs = [];
  if (!jobs.length) return { failed };
  // 한 장 읽을 때마다 대시보드로 보내, 중간에 멈춰도 읽은 만큼은 남게 한다.
  const send = (page) => chrome.tabs.sendMessage(home.id, { type: "catch-page", page }).catch(() => {});
  const listUrl = (date) => `${CATCH}reserv/list/new?date=${ymd(date)}`;
  const open = async (date) => { const tab = await chrome.tabs.create({ url: listUrl(date), active: false, windowId: home.windowId, index: home.index + 1 }); tabs.push(tab.id); return tab.id; };
  const go = (id, date) => chrome.tabs.update(id, { url: listUrl(date) }).catch(() => {});
  const main = await open(jobs[0].dates[0]);
  let origin = null, current = null, keep = false, blind = 0;
  const pick = async (id, branch) => inCatch(id, catchBranch, [branch]);
  try {
    const now = await pick(main, null);
    if (now.error) { keep = !quiet && now.error === "login"; return { error: now.error, failed }; }
    current = origin = now.branch;
    if (!origin) return { error: "store", failed, samples: now.samples };
    // 지금 골라져 있는 지점부터 읽어 매장을 바꾸는 횟수를 줄인다.
    for (const job of [...jobs].sort((a, b) => (b.branch === origin) - (a.branch === origin))) {
      if (current !== job.branch) {
        const sw = await pick(main, job.branch);
        if (sw.branch !== job.branch) { failed.push({ branch: job.branch, why: sw.why || sw.error || "", samples: sw.samples || [] }); current = sw.branch || current; continue; }
        current = job.branch;
      }
      const queue = [...job.dates];
      let error = null;
      const work = async (id) => {
        while (queue.length && !error) {
          const date = queue.shift();
          await go(id, date);
          let page = await inCatch(id, catchDay, [date, job.branch], date);
          // 탭마다 지점을 따로 기억하는 경우, 이 탭에서도 지점을 고른 뒤 다시 읽는다.
          if (!page.error && page.branch !== job.branch) {
            const sw = await pick(id, job.branch);
            if (sw.branch !== job.branch && id !== main) { queue.push(date); return; }
            await go(id, date);
            page = await inCatch(id, catchDay, [date, job.branch], date);
          }
          if (page.error === "login" || page.error === "closed") { error = page.error; return; }
          if (page.error || page.branch !== job.branch || page.date !== date) page = { branch: job.branch, date, rows: [], complete: false, samples: page.samples || [], why: page.why || page.error || "다른 지점" };
          await send(page);
          // 첫 화면부터 한 줄도 읽지 못하면 화면 모양이 다른 것이므로, 오래 붙잡지 않고 바로 알린다.
          if (page.complete || page.rows.length) blind = -1; else if (blind >= 0 && ++blind >= 3) { error = "layout"; return; }
        }
      };
      const ids = [main, ...tabs.filter((id) => id !== main)];
      await Promise.all(Array.from({ length: Math.min(CATCH_TABS, queue.length) }, async (_, i) => work(ids[i] ?? (await open(job.dates[i])))));
      if (queue.length && !error) await work(main);
      if (error) { keep = !quiet && error === "login"; return { error, failed }; }
    }
    return { failed };
  } finally {
    if (origin && current !== origin && !keep) await pick(main, origin); // 원래 보고 있던 지점으로 되돌림
    if (keep) await chrome.tabs.update(main, { active: true }).catch(() => {}); // 로그인은 사람이 직접 한다
    await Promise.all(tabs.filter((id) => !(keep && id === main)).map((id) => chrome.tabs.remove(id).catch(() => {})));
  }
}

async function inCatch(tabId, func, args, date) {
  let tab;
  // 주소가 바뀌는 즉시 시작한다. 광고나 상담창까지 다 뜨기를 기다리지 않는다.
  for (let i = 0; i < 100; i++) {
    await sleep(100);
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return { error: "closed" };
    if (date ? tab.url?.includes(ymd(date)) && !tab.pendingUrl : tab.url?.startsWith(CATCH) && !tab.pendingUrl) break;
    if (i > 5 && tab.status === "complete") break;
  }
  if (!tab.url?.startsWith(CATCH)) return { error: "login" };
  const target = { tabId };
  for (let i = 0; i < 4; i++) {
    // 뒤쪽 탭에서도 화면이 멈추지 않고 그려지게 한다. 도우미가 연 탭에만 적용된다.
    await chrome.scripting.executeScript({ target, world: "MAIN", injectImmediately: true, func: keepDrawing }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ["catch-page.js"] }).catch(() => {});
    const [res] = await chrome.scripting.executeScript({ target, func, args }).catch(() => []);
    if (res?.result) return res.result;
    await sleep(500); // 읽는 도중 화면이 새로 열린 경우 다시 확인
  }
  tab = await chrome.tabs.get(tabId).catch(() => null);
  return { error: !tab ? "closed" : tab.url?.startsWith(CATCH) ? "failed" : "login" };
}
function keepDrawing() {
  if (window.__ykAwake) return;
  window.__ykAwake = true;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.hasFocus = () => true;
  window.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);
  window.cancelAnimationFrame = (n) => clearTimeout(n);
}
const catchBranch = (want) => window.__yk.branch(want || null);
const catchDay = (date, branch) => window.__yk.day(date, branch);
