/**
 * 예약 메일 해석기 (네이버 예약 / 캐치테이블)
 * 순수 함수만 있어서 Apps Script와 Node(test.js) 양쪽에서 그대로 실행됩니다.
 * 필수값을 하나라도 못 읽으면 추측하지 않고 kind:"unparsed"와 이유를 돌려줍니다.
 */
var BRANCH_RULES = [
  { branch: "인천 본관", pattern: /연경\s*본관/ },
  { branch: "인천 신관", pattern: /연경\s*신관|동화마을\s*연경/ },
  { branch: "서울 연희점", pattern: /연희점/ }
];
// 상품/테이블타입 → 대시보드 "좌석/룸" 값 (위에서부터 먼저 맞는 것)
var ROOM_RULES = [
  { pattern: /룸|방/, room: "룸요청" },
  { pattern: /홀/, room: "홀" },
  { pattern: /일반/, room: "일반" }
];
// 요청사항 뒤에 붙는 안내문의 시작으로 보이는 줄
var FOOTER = /^(https?:\/\/|※|본 메일은|이 메일은|발신전용|copyright|ⓒ|©|<https?:|\[?image:|예약\s*내역\s*(확인|보기|바로가기)|자세히 보기)/i;
var NAVER_LABELS = ["예약번호", "예약상품", "이용일시", "결제상태", "결제수단", "결제예상금액", "환불금액", "환불수수료", "결제금액", "매장방문결제"];
var CATCH_LABELS = ["날짜", "시간", "인원", "테이블타입", "요청사항", "메뉴", "예약금", "예약 등록", "이름", "전화번호", "이메일", "고객메모"];

function parseReservationMail(subject, body) {
  try {
    subject = String(subject || "");
    var cells = toCells_(body);
    var head = cells.slice(0, 12).join(" ");
    if (/네이버\s*예약/.test(subject)) return parseNaver_(subject, cells);
    if (/캐치테이블/.test(subject + " " + head)) return parseCatch_(subject, body);
    throw new Error("네이버/캐치테이블 메일이 아닙니다");
  } catch (e) {
    return { kind: "unparsed", reason: String(e.message || e) };
  }
}

function parseNaver_(subject, cells) {
  var title = subject.replace(/\s/g, "");
  var kind = /취소(하셨|되었)습니다/.test(title) ? "cancel" : /변경(하셨|되었)습니다/.test(title) ? "change" : /확정되었습니다/.test(title) ? "new" : "";
  if (!kind) throw new Error("알 수 없는 네이버 메일 종류");

  var nameAt = indexOfLabel_(cells, "예약자명");
  if (nameAt < 0) throw new Error("예약자명 없음");
  var ev = {
    kind: kind, source: "naver", channel: "네이버",
    branch: findBranch_(subject + " " + cells.slice(0, nameAt).join(" ")),
    name: field_(cells, "예약자명", ["예약신청 일시", "예약변경 일시", "예약취소 일시"]).replace(/\s*님$/, ""),
    phone: "-"
  };

  var heading = { "new": "예약내역", change: "신규예약내역", cancel: "예약취소내역" }[kind];
  var start = cells.indexOf(heading, nameAt);
  if (start < 0) throw new Error(heading + " 없음");
  var end = cells.length;
  if (kind === "change") {
    // 요청사항에 같은 문구가 있어도 진짜 구역을 고르도록 마지막 것을 사용
    end = cells.lastIndexOf("예약취소내역");
    if (end <= start) throw new Error("변경 전 예약번호 없음");
    ev.previousId = bookingNo_(cells.slice(end + 1));
  }
  var sec = cells.slice(start + 1, end);
  var memoAt = firstLabel_(sec, ["요청사항", "취소사유"]);
  var info = memoAt < 0 ? sec : sec.slice(0, memoAt);
  ev.externalId = bookingNo_(info);

  var when = field_(info, "이용일시", NAVER_LABELS);
  setDateTime_(ev, when);
  var pax = when.match(/(\d+)\s*명(?:\s*\(([^)]*)\))?/);
  if (!pax) throw new Error("인원 없음");
  ev.pax = Number(pax[1]);
  // "(성인3, 어린이1, 영유아1)" → 아동 2
  ev.kids = 0;
  (pax[2] || "").replace(/(?:어린이|영유아|유아|아동)\s*(\d+)/g, function (_, n) { ev.kids += Number(n); });
  ev.room = mapRoom_(field_(info, "예약상품", NAVER_LABELS));

  var status = field_(info, "결제상태", NAVER_LABELS);
  var price = field_(info, "결제금액", NAVER_LABELS) || field_(info, "결제예상금액", NAVER_LABELS);
  ev.paymentStatus = /환불완료/.test(status) ? "refunded" : /결제완료/.test(status) ? "paid" : "unpaid";
  // "매장방문결제"의 결제예상금액은 예약금이 아니라 매장에서 받을 음식값이므로 제외
  ev.deposit = ev.paymentStatus === "unpaid" ? 0 : lastWon_(price);
  ev.menu = menuFrom_(price);
  ev.duck = duckFrom_(price);
  ev.memo = memoAt >= 0 && labelValue_(sec[memoAt], "요청사항") !== null ? freeText_(sec.slice(memoAt), "요청사항") : "";
  ev.cancelReason = memoAt >= 0 && labelValue_(sec[memoAt], "취소사유") !== null ? freeText_(sec.slice(memoAt), "취소사유") : "";
  return check_(ev);
}

function parseCatch_(subject, body) {
  // 실제 메일은 "*날짜* 2026년 ... *시간* 오후 8:00"처럼 항목이 별표로 감싸져 한 줄에 이어짐
  var cells = toCells_(String(body).replace(new RegExp("\\*\\s*(" + CATCH_LABELS.join("|") + ")\\s*\\*", "g"), "\n$1\n").replace(/\*/g, ""));
  var infoAt = cells.indexOf("예약정보");
  var custAt = cells.lastIndexOf("고객정보");
  if (infoAt < 0 || custAt <= infoAt) throw new Error("예약정보/고객정보 구역 없음");
  var headCells = cells.slice(0, infoAt), head = headCells.join("").replace(/\s/g, "");
  var title = subject.replace(/\s/g, "");
  var kind = /예약이취소되었습니다/.test(head) || /예약취소요청알림/.test(title) ? "cancel"
    : /신규예약이접수되었습니다/.test(head) || /예약접수알림/.test(title) ? "new" : "";
  if (!kind) throw new Error("알 수 없는 캐치테이블 메일 종류(변경 메일은 샘플 필요)");

  var sec = cells.slice(infoAt + 1, custAt), memoAt = firstLabel_(sec, ["요청사항"]);
  var info = memoAt < 0 ? sec : sec.slice(0, memoAt), cust = cells.slice(custAt + 1);
  var memoEnd = sec.length;
  ["예약 등록", "예약금", "메뉴"].forEach(function (l) { var i = sec.lastIndexOf(l); if (i > memoAt && i < memoEnd) memoEnd = i; });
  var extra = sec.slice(memoEnd), labels = CATCH_LABELS, custLabels = CATCH_LABELS;
  var ev = {
    kind: kind, source: "catchtable", channel: "캐치테이블",
    branch: findBranch_(subject + " " + headCells.join(" ")),
    name: field_(cust, "이름", custLabels).replace(/\s*\((신규|재방문[^)]*|단골[^)]*)\)\s*$/, "")
  };
  setDateTime_(ev, field_(info, "날짜", labels) + " " + field_(info, "시간", labels));
  var pax = field_(info, "인원", labels).match(/(\d+)\s*명/);
  if (!pax) throw new Error("인원 없음");
  ev.pax = Number(pax[1]);
  ev.kids = 0;
  var phone = field_(cust, "전화번호", custLabels).match(/\+?\d[\d-]{7,}\d/);
  if (!phone) throw new Error("전화번호 없음");
  ev.phone = phone[0];
  ev.room = mapRoom_(field_(info, "테이블타입", labels));
  ev.menu = field_(extra, "메뉴", labels);
  ev.duck = catchDuck_(ev.menu, ev.pax);
  ev.deposit = lastWon_(field_(extra, "예약금", labels));
  ev.paymentStatus = "unpaid";
  ev.memo = memoAt < 0 ? "" : freeText_(sec.slice(memoAt, memoEnd), "요청사항");
  // 관리자 페이지 링크의 seq가 예약번호. 없으면 "지점+날짜+시간+전화번호"를 대신 사용
  var seq = String(body).match(/reserv\/view\?seq=(\d+)/);
  ev.externalId = seq ? seq[1] : [ev.branch, ev.date, ev.time, ev.phone.replace(/\D/g, "")].join("|");
  return check_(ev);
}

// ---- 도우미 ----
function toCells_(body) {
  return String(body || "").replace(/<!--[\s\S]*?-->/g, "\n").replace(/[\u00a0\u3000]/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "")
    .split(/[\r\n\t]+/).map(function (s) { return s.replace(/ +/g, " ").replace(/^[\s*]+|[\s*]+$/g, ""); }).filter(function (s) { return s && !/^-{3,}$/.test(s); });
}
/** 칸이 해당 항목이면 같은 칸의 값(없으면 ""), 아니면 null */
function labelValue_(cell, label) {
  if (cell === label) return "";
  return cell.indexOf(label + " ") === 0 ? cell.slice(label.length + 1).replace(/^:\s*/, "").trim() : null;
}
function indexOfLabel_(cells, label) {
  for (var i = 0; i < cells.length; i++) if (labelValue_(cells[i], label) !== null) return i;
  return -1;
}
function firstLabel_(cells, labels) {
  var hits = labels.map(function (l) { return indexOfLabel_(cells, l); }).filter(function (i) { return i >= 0; });
  return hits.length ? Math.min.apply(null, hits) : -1;
}
function field_(cells, label, stops) {
  var i = indexOfLabel_(cells, label);
  if (i < 0) return "";
  var out = [labelValue_(cells[i], label)];
  for (var j = i + 1; j < cells.length; j++) {
    if (stops.some(function (s) { return labelValue_(cells[j], s) !== null; })) break;
    out.push(cells[j]);
  }
  return out.join(" ").trim();
}
function freeText_(cells, label) {
  var out = [labelValue_(cells[0], label)];
  for (var i = 1; i < cells.length && !FOOTER.test(cells[i]); i++) out.push(cells[i]);
  var text = out.filter(String).join("\n").slice(0, 1000);
  return text === "-" ? "" : text;
}
function bookingNo_(cells) {
  var m = field_(cells, "예약번호", NAVER_LABELS).match(/^\d{6,}/);
  if (!m) throw new Error("예약번호 없음");
  return m[0];
}
function findBranch_(text) {
  var hits = BRANCH_RULES.filter(function (r) { return r.pattern.test(text); });
  if (hits.length !== 1) throw new Error("지점을 구분할 수 없음");
  return hits[0].branch;
}
function mapRoom_(text) {
  for (var i = 0; i < ROOM_RULES.length; i++) if (ROOM_RULES[i].pattern.test(text)) return ROOM_RULES[i].room;
  return "";
}
function setDateTime_(ev, text) {
  var d = text.match(/(\d{4})\s*[.년]\s*(\d{1,2})\s*[.월]\s*(\d{1,2})/);
  var t = text.match(/(오전|오후)\s*(\d{1,2}):(\d{2})/);
  if (!d || !t) throw new Error("날짜/시간을 읽을 수 없음");
  var p = function (n) { return ("0" + n).slice(-2); };
  ev.date = d[1] + "-" + p(d[2]) + "-" + p(d[3]);
  ev.time = p((Number(t[2]) % 12) + (t[1] === "오후" ? 12 : 0)) + ":" + t[3];
}
function lastWon_(text) {
  var all = text.match(/[\d,]+(?=\s*원)/g);
  return all ? Number(all[all.length - 1].replace(/,/g, "")) : 0;
}
/** "성인(4) 0원 + 식사이용권(4)100,000원 = ..." → "식사이용권 4" */
function menuFrom_(price) {
  return price.split("=")[0].split("+").map(function (p) {
    var m = p.trim().match(/^(.+)\((\d+)\)\s*[\d,]+\s*원$/);
    if (!m || /^(성인|어린이|영유아|유아|아동)$/.test(m[1].trim())) return "";
    return m[1].replace(/\s*예약$/, "").trim() + " " + m[2];
  }).filter(String).join(", ");
}
/** 북경오리 대(大)·한마리=1마리, 소(小)·반마리=0.5마리 */
function duckFrom_(price) {
  var total = 0;
  price.split("=")[0].replace(/오리\s*\(\s*([大小대소]|한\s*마리|반\s*마리)\s*\)[^+(]*\((\d+)\)/g, function (_, size, n) {
    total += Number(n) * (/[大대한]/.test(size) ? 1 : 0.5);
  });
  return total;
}
/** 캐치테이블 "북경오리 한마리 X6": X 뒤 숫자가 예약 인원과 같으면 인원수로 보고 1개로 계산 */
function catchDuck_(menu, pax) {
  var total = 0;
  menu.replace(/오리\s*\(?\s*(한\s*마리|반\s*마리|大|小)\s*\)?\s*X\s*(\d+)/gi, function (_, size, n) {
    total += (Number(n) === pax ? 1 : Number(n)) * (/[한大]/.test(size) ? 1 : 0.5);
  });
  return total;
}
function check_(ev) {
  if (!ev.name) throw new Error("이름 없음");
  if (!(ev.pax > 0) || ev.kids > ev.pax) throw new Error("인원 확인 필요");
  return ev;
}

if (typeof module !== "undefined") module.exports = { parseReservationMail: parseReservationMail };
