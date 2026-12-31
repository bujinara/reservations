// 캐치테이블 화면 안에서 실행된다. 표의 제목 줄을 기준으로 칸을 찾아 글자와 pay 표시를 읽는다.
window.__yk ||= (() => {
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); chrome.runtime.sendMessage({ type: "sleep", ms }).then(r, () => {}); });
  const squash = (v) => String(v || "").replace(/\s+/g, " ").trim();
  const text = (el) => squash(el.textContent);
  const box = (el) => el.getBoundingClientRect();
  const mid = (r) => r.top + r.height / 2;
  const all = (root = document.body) => [...root.querySelectorAll("*")].filter((el) => !/^(script|style|noscript)$/i.test(el.tagName));
  // 글자가 조건에 맞는 가장 안쪽 칸만 고른다.
  const smallest = (re, root) => { const hit = all(root).filter((el) => el.textContent.length < 80 && re.test(text(el)) && box(el).width); return hit.filter((el) => !hit.some((o) => o !== el && el.contains(o))); };
  const leaves = (root) => all(root).filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
  const own = (el) => squash([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(" "));
  const branchOf = (v) => (/신관|동화마을/.test(v) ? "인천 신관" : /연희/.test(v) ? "서울 연희점" : /본관/.test(v) ? "인천 본관" : null);
  const STORE = /^[가-힣 ]{0,12}연경[가-힣 ()]{0,12}$/;
  const isLogin = () => Boolean([...document.querySelectorAll('input[type="password"]')].find((i) => box(i).width));
  const switcher = () => smallest(STORE).filter((el) => branchOf(text(el))).sort((a, b) => box(a).top - box(b).top || box(a).left - box(b).left)[0];

  // 손님 정보와 글자는 가리고 화면 구조만 남긴다. 읽지 못했을 때 살펴보기 위한 것
  const WORDS = ["방문", "시간", "상태", "고객명", "전화번호", "메뉴", "예약금", "결제", "금액", "완료", "취소", "노쇼", "오전", "오후", "전체", "연경", "본관", "신관", "연희점", "pay"];
  const hide = (v) => v.split(new RegExp(`(${WORDS.join("|")})`)).map((s) => (WORDS.includes(s) ? s : s.replace(/\d/g, "0").replace(/[A-Za-z가-힣ㄱ-ㅎ]/g, "가"))).join("");
  const outline = (el) => {
    const copy = el.cloneNode(true), inputs = [...el.querySelectorAll("input")].map((i) => i.value);
    copy.querySelectorAll("input").forEach((i, n) => i.setAttribute("value", inputs[n]));
    copy.querySelectorAll("script,style,noscript,link").forEach((n) => n.remove());
    copy.querySelectorAll("path").forEach((n) => n.setAttribute("d", ""));
    for (const n of [copy, ...copy.querySelectorAll("*")]) {
      for (const a of [...n.attributes]) if (a.name === "src" || a.name === "href") n.setAttribute(a.name, a.value.split("?")[0].slice(0, 160).replace(/\d{4,}/g, "0000")); else if (!["class", "style", "d", "fill", "viewBox", "width", "height"].includes(a.name)) n.setAttribute(a.name, hide(a.value));
      for (const t of n.childNodes) if (t.nodeType === 3) t.data = hide(t.data); else if (t.nodeType === 8) t.data = "";
    }
    return copy.outerHTML.slice(0, 60000);
  };

  async function branch(want) {
    let el;
    for (let i = 0; i < 60 && !(el = switcher()); i++) { if (isLogin()) return { error: "login" }; await wait(250); }
    if (!el) return { branch: null, samples: [outline(document.body)] };
    const now = branchOf(text(el));
    if (!want || now === want) return { branch: now };
    const fire = (t, kinds) => kinds.forEach((k) => t.dispatchEvent(new (k.startsWith("p") ? PointerEvent : MouseEvent)(k, { bubbles: true, cancelable: true, view: window, button: 0 })));
    const FULL = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
    const options = () => smallest(STORE).filter((o) => o !== el && !el.contains(o) && !o.contains(el) && branchOf(text(o)));
    const find = () => options().find((o) => branchOf(text(o)) === want);
    // 목록을 여는 방식이 화면마다 달라 몇 가지 방법으로 눌러 본다.
    let option = find();
    for (const kinds of [["click"], FULL, ["pointerdown", "mousedown"]]) {
      if (option) break;
      fire(el, kinds);
      for (let i = 0; i < 8 && !option; i++) { await wait(200); option = find(); }
    }
    const report = (step) => ({ branch: branchOf(text(switcher() || el)), why: `${step} · 보이는 지점 ${[...new Set(options().map((o) => branchOf(text(o))))].join(", ") || "없음"}`, samples: [outline(document.body)] });
    if (!option) { const r = report("지점 목록에서 찾지 못함"); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return r; }
    fire(option, FULL);
    for (let i = 0; i < 32; i++) { await wait(250); const s = switcher(); if (s && branchOf(text(s)) === want && (i > 3 || !options().length)) return { branch: want }; }
    return report("골랐지만 바뀌지 않음");
  }

  const isOrange = ([r, g, b]) => r >= 190 && g <= 130 && b <= 100;
  const isColor = ([r, g, b, a = 1]) => a > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) > 40;
  const rgb = (v) => { const m = String(v).match(/^rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/); return m ? m.slice(1).map((n) => (n === undefined ? 1 : Number(n))) : null; };
  const hexes = (v) => (v.match(/(?:#|%23)[0-9a-f]{6}\b|(?:#|%23)[0-9a-f]{3}\b/gi) || []).map((h) => { h = h.replace(/^(#|%23)/, ""); if (h.length === 3) h = [...h].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); }).filter(isColor);
  const seenImages = new Map();
  async function imageColors(src) {
    if (!seenImages.has(src)) seenImages.set(src, (async () => {
      try {
        if (/^data:image\/svg/i.test(src)) return hexes(/;base64,/.test(src) ? atob(src.split(",")[1]) : src);
        const blob = await (await fetch(src, { signal: AbortSignal.timeout(3000) })).blob();
        if (/svg/.test(blob.type)) return hexes(await blob.text());
        const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height), x = c.getContext("2d");
        x.drawImage(bmp, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data, out = [0, 0];
        for (let i = 0; i < d.length; i += 4) if (isColor([d[i], d[i + 1], d[i + 2], d[i + 3] / 255])) out[isOrange([d[i], d[i + 1], d[i + 2]]) ? 0 : 1]++;
        return out[0] + out[1] ? [out[0] > out[1] ? [255, 61, 0] : [0, 200, 90]] : [];
      } catch { return []; }
    })());
    return seenImages.get(src);
  }
  /** 고객명 칸의 작은 아이콘 하나가 pay인지: true, 아니면 false, 알 수 없으면 null */
  async function isPay(el) {
    if (/customer_grade/.test(el.src || "")) return false; // 고객 등급 표시
    const st = getComputedStyle(el), bg = st.backgroundImage.match(/url\("?(.+?)"?\)/)?.[1];
    let colors = [];
    if (/^svg$/i.test(el.tagName)) colors = [el, ...el.querySelectorAll("*")].filter((n) => !n.closest("defs,clipPath,mask") && !/^(svg|g)$/i.test(n.tagName)).map((n) => rgb(getComputedStyle(n).fill)).filter((c) => c && isColor(c));
    else if (/^img$/i.test(el.tagName)) colors = await imageColors(el.currentSrc || el.src);
    else if (bg) colors = await imageColors(bg);
    const back = rgb(st.backgroundColor);
    if (!colors.length && back && isColor(back)) colors = [back];
    const label = [el, ...el.querySelectorAll("*")].flatMap((n) => [...n.attributes].filter((a) => !["d", "style"].includes(a.name)).map((a) => a.value)).join(" ") + " " + text(el);
    if (colors.length) return isOrange(colors[0]);
    if (/naver|npay/i.test(label)) return false;
    return /(^|[^a-z])(catch)?[-_]?pay([^a-z]|$)/i.test(label) ? true : null;
  }

  // 화면에 적힌 날짜들. 글자뿐 아니라 입력칸에 들어 있는 날짜도 본다.
  function shownDates() {
    const values = [...smallest(/(^|\D)(20)?\d{2}[.\-/] ?\d{1,2}[.\-/] ?\d{1,2}(\D|$)/).map(text), ...[...document.querySelectorAll("input,button")].filter((i) => box(i).width).flatMap((i) => [i.value, i.getAttribute("aria-label")])];
    return values.map((v) => String(v || "").match(/(?:^|\D)(?:20)?(\d{2})[.\-/] ?(\d{1,2})[.\-/] ?(\d{1,2})(?:\D|$)/)).filter(Boolean).map((m) => `20${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
  }

  // 예약이 없는 날은 팀 수 없이 큰 그림과 안내 글만 나온다.
  const isEmptyDay = () => !smallest(SECTION).length && !smallest(/^고객명$/).length && [...document.querySelectorAll("svg")].some((g) => { const r = box(g), t = g.nextElementSibling; return r.width >= 60 && r.width <= 160 && t && box(t).width && /^[가-힣 .,!?]{5,40}$/.test(text(t)); });

  const HEAD = { time: "방문 시간", name: "고객명", phone: "전화번호", menu: "메뉴", status: "예약금 상태", amount: "결제 금액" };
  const KNOWN = /^(방문 ?시간|상태|고객명|자동결제|전화번호|인원|테이블|메뉴|요청사항|예약금 ?상태|결제 ?금액)/;
  const SECTION = /^(대기|신청 ?중|예약|착석|완료|취소 및 노쇼|취소|노쇼) ?\d+ ?팀/;
  function snapshot() {
    const titles = smallest(/^고객명$/), heads = titles.map((n) => {
      const y = mid(box(n)), cells = smallest(KNOWN).filter((c) => Math.abs(mid(box(c)) - y) < 8).map((c) => ({ left: box(c).left, title: text(c) })).sort((a, b) => a.left - b.left);
      return { y, cells };
    }).filter((h) => h.cells.length >= 4).sort((a, b) => a.y - b.y);
    const sections = smallest(SECTION).map((el) => ({ y: mid(box(el)), name: text(el).match(SECTION)[1] })).sort((a, b) => a.y - b.y);
    const times = smallest(/^(오전|오후) ?\d{1,2}:\d{2}$/), rows = [];
    for (const t of times) {
      const y = mid(box(t)), head = heads.filter((h) => h.y < y).pop() || heads[0];
      if (!head) continue;
      let row = t;
      while (row.parentElement && ![...times, ...titles].some((o) => o !== t && row.parentElement.contains(o)) && box(row.parentElement).height <= 260 && row.parentElement !== document.body) row = row.parentElement;
      // 한 줄이 한 덩어리로 묶여 있지 않으면 높이로 줄을 나눈다.
      const whole = row.contains(t) && box(row).right > head.cells[head.cells.length - 1].left, scope = whole ? row : document.body, inRow = (el) => whole || Math.abs(mid(box(el)) - y) < 18;
      const col = (el) => head.cells.filter((c) => c.left <= box(el).left + 8).pop()?.title.replace(/\s/g, "") || "";
      const cell = (key) => leaves(scope).filter((el) => inRow(el) && box(el).width && col(el).startsWith(HEAD[key].replace(" ", "")));
      const icons = all(scope).filter((el) => { const r = box(el); return inRow(el) && r.width >= 8 && r.width <= 34 && r.height >= 8 && r.height <= 34 && col(el).startsWith("고객명") && !el.parentElement.closest("svg") && (/^(svg|img|canvas)$/i.test(el.tagName) || getComputedStyle(el).backgroundImage !== "none" || /^pay$/i.test(text(el))); });
      rows.push({
        el: whole ? row : t, icons, time: text(t), section: sections.filter((s) => s.y < y).pop()?.name || "",
        name: cell("name").map(own).find((v) => v && !/^pay$/i.test(v)) || "", phone: cell("phone").map(own).join(""), menu: squash(cell("menu").map(own).join(" ")),
        status: squash(cell("status").map(own).join(" ")), amount: cell("amount").map(own).join(""),
        ids: whole ? [...new Set([row, ...row.querySelectorAll("*")].flatMap((n) => [...n.attributes].filter((a) => /^(href|id|data-|value|key)/.test(a.name)).flatMap((a) => a.value.match(/\d{6,}/g) || [])))].slice(0, 20) : [],
      });
    }
    return { rows, times: times.length, cols: heads[0]?.cells.map((c) => c.title.replace(/\s/g, "")) || [] };
  }

  async function day(want, store) {
    const start = Date.now(), seen = new Map();
    let total = null, cols = [], dates = null, dated = false, timeCount = 0, calm = 0, zeroAt = 0;
    while (Date.now() - start < 20000) {
      if (isLogin()) return { error: "login" };
      const at = switcher(); if (at && store && branchOf(text(at)) !== store) return { branch: branchOf(text(at)), date: want, rows: [], samples: [] };
      const shown = shownDates(), n = smallest(/전체 ?[\d,]+ ?팀/)[0];
      dated = shown.includes(want);
      // 날짜 글자를 못 찾으면 주소의 날짜를 따르되, 확실하지 않다고 표시해 예약일을 옮기는 데는 쓰지 않는다.
      dates = dated || (!shown.length && location.search.includes(want.replace(/-/g, ""))) ? want : shown[0] || null;
      total = n ? Number(text(n).match(/전체 ?([\d,]+)/)[1].replace(/,/g, "")) : null;
      if (total === null) { const parts = smallest(SECTION); if (parts.length) total = parts.reduce((a, el) => a + Number(text(el).match(/(\d+) ?팀/)[1]), 0); }
      const empty = total === null && isEmptyDay();
      if (empty) total = 0;
      if (dates === want) {
        const snap = snapshot(), nth = {}, before = seen.size;
        timeCount = Math.max(timeCount, snap.times);
        if (snap.cols.length) cols = snap.cols;
        for (const r of snap.rows) {
          const key = [r.time, r.phone, r.name, r.menu, r.section].join("|"); nth[key] = (nth[key] || 0) + 1;
          const pays = await Promise.all(r.icons.map(isPay)), id = key + "#" + nth[key];
          seen.set(id, { ...r, pay: pays.includes(true) ? true : pays.includes(null) ? null : false });
        }
        calm = seen.size === before ? calm + 1 : 0;
        if (total > 0 && seen.size >= total && calm >= 2) break;
        if (total === null && seen.size && calm >= 12) break;
        // 처음에 잠깐 0팀으로 보일 수 있어 조금 기다렸다가 빈 날로 본다.
        if (total === 0) { zeroAt ||= Date.now(); if (Date.now() - zeroAt > (empty ? 1500 : 2500)) break; } else zeroAt = 0;
        if (total > seen.size && calm >= 3) {
          let moved = false;
          for (const el of [document.scrollingElement, ...all()]) {
            if (!el || el.scrollHeight <= el.clientHeight + 4 || (el !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(el).overflowY))) continue;
            const y = el.scrollTop; el.scrollTop = y + el.clientHeight * 0.8; if (el.scrollTop > y) moved = true;
            if (document.hidden) (el === document.scrollingElement ? document : el).dispatchEvent(new Event("scroll"));
          }
          if (!moved && calm >= 10) break;
        }
      }
      await wait(300);
    }
    const s = switcher(), list = [...seen.values()], complete = dates === want && (total === null ? list.length > 0 : list.length >= total);
    const odd = !complete || list.some((r) => r.pay === null || !r.name || !r.phone);
    const pick = [list.find((r) => r.pay === null), list.find((r) => r.icons.length > 1), list.find((r) => !r.name || !r.phone)].filter(Boolean);
    return {
      branch: s ? branchOf(text(s)) : null, date: dates, dated, total, complete, cols,
      why: complete ? "" : `지점 ${s ? "O" : "X"} · 날짜 ${dated ? "O" : shownDates().slice(0, 2).join(",") || "X"} · 팀 수 ${total ?? "X"} · 표 제목 ${cols.length} · 시간 ${timeCount} · 읽은 줄 ${list.length} · 안쪽 화면 ${document.querySelectorAll("iframe").length}`,
      rows: list.map(({ el, icons, ...r }) => r),
      samples: odd ? [...new Set(pick.length ? pick.map((r) => outline(r.el)) : [outline(document.body)])] : [],
    };
  }
  return { branch, day };
})();
