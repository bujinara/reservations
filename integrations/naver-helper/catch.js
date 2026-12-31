// 캐치테이블 예약 목록을 지점·날짜별로 열어 읽는다. 매장 선택 말고는 아무것도 누르지 않으며, 읽은 내용은 저장하지 않는다.
const CATCH = "https://manager.catchtable.co.kr/";
const CATCH_TABS = 3;

async function readCatch(home, plan) {
  const jobs = plan.filter((p) => p.dates?.length), pages = [], failed = [], tabs = [];
  if (!jobs.length) return { pages, failed };
  const open = async (date) => {
    const url = `${CATCH}reserv/list/new?date=${date.replace(/-/g, "")}`, tab = await chrome.tabs.create({ url, active: false, windowId: home.windowId, index: home.index + 1 });
    tabs.push(tab.id); return tab.id;
  };
  const go = (id, date) => chrome.tabs.update(id, { url: `${CATCH}reserv/list/new?date=${date.replace(/-/g, "")}` });
  const main = await open(jobs[0].dates[0]);
  let origin = null, keep = false, misses = 0;
  try {
    const now = await inCatch(main, catchBranch, []);
    if (now.error) { keep = now.error === "login"; return { error: now.error, pages, failed }; }
    origin = now.branch;
    if (!origin) return { error: "store", pages, failed, samples: now.samples };
    let current = origin;
    // 지금 골라져 있는 지점부터 읽어 매장을 바꾸는 횟수를 줄인다.
    for (const job of [...jobs].sort((a, b) => (b.branch === origin) - (a.branch === origin))) {
      if (current !== job.branch) {
        const sw = await inCatch(main, catchBranch, [job.branch]);
        if (sw.branch !== job.branch) { failed.push({ branch: job.branch, samples: sw.samples || [] }); if (sw.branch) current = sw.branch; continue; }
        current = job.branch;
      }
      const queue = [...job.dates], retry = [];
      let error = null;
      const work = async (id, first) => {
        for (;;) {
          const date = queue.shift() || (first && retry.shift());
          if (!date || error) return;
          await go(id, date).catch(() => {});
          const page = await inCatch(id, catchDay, [date]);
          if (page.error === "login" || page.error === "closed") { error = page.error; return; }
          // 새로 연 탭에 다른 지점이 뜨면 그 내용은 버리고, 지점을 고른 탭에서 다시 읽는다.
          if (page.branch !== job.branch && !first) { retry.push(date); return; }
          if (page.branch !== job.branch || page.date !== date) { pages.push({ branch: job.branch, date, rows: [], complete: false, samples: page.samples, why: page.why }); if (misses >= 0 && ++misses >= 2) { error = "layout"; return; } continue; }
          pages.push(page);
          // 첫 화면부터 표를 읽지 못하면 화면 모양이 다른 것이므로, 오래 붙잡지 않고 바로 알린다.
          if (page.complete) misses = -1; else if (misses >= 0 && ++misses >= 2) { error = "layout"; return; }
        }
      };
      const extra = Math.min(CATCH_TABS, queue.length) - 1;
      await Promise.all([work(main, true), ...Array.from({ length: Math.max(0, extra) }, async () => { const d = queue[0]; if (d) await work(await open(d), false); })]);
      if (retry.length && !error) await work(main, true);
      if (error === "layout" && current !== origin) await inCatch(main, catchBranch, [origin]);
      if (error) { keep = error === "login"; return { error, pages, failed }; }
    }
    if (current !== origin) await inCatch(main, catchBranch, [origin]); // 원래 보고 있던 지점으로 되돌림
    return { pages, failed };
  } finally {
    if (keep) await chrome.tabs.update(main, { active: true }).catch(() => {}); // 로그인은 사람이 직접 한다
    await Promise.all(tabs.filter((id) => !(keep && id === main)).map((id) => chrome.tabs.remove(id).catch(() => {})));
  }
}

async function inCatch(tabId, func, args) {
  let tab;
  // 뒤쪽 탭에서도 화면이 멈추지 않고 그려지게 한다. 도우미가 연 탭에만 적용된다.
  for (let i = 0; i < 4; i++) { await sleep(100); await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", injectImmediately: true, func: keepDrawing }).catch(() => {}); }
  for (let i = 0; i < 60; i++) {
    tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return { error: "closed" };
    if (tab.status === "complete") break;
    await sleep(300);
  }
  if (!tab.url?.startsWith(CATCH)) return { error: "login" };
  for (let i = 0; i < 2; i++) {
    const target = { tabId };
    await chrome.scripting.executeScript({ target, files: ["catch-page.js"] }).catch(() => {});
    const [res] = await chrome.scripting.executeScript({ target, func, args }).catch(() => []);
    if (res?.result) return res.result;
    await sleep(1200); // 매장을 바꾸며 화면이 새로 열린 경우 한 번 더 확인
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
const catchDay = (date) => window.__yk.day(date);
