/**
 * Gmail → Supabase 예약 연동 (Google Apps Script)
 * 스크립트 속성: INGEST_TOKEN
 */
// 이 주소에서 온 메일만 처리
var SENDERS = ["naverbooking_noreply@navercorp.com", "no-reply@catchtable.co.kr"];
// index.html과 같은 주소와 공개용 키
var SUPABASE_URL = "https://bodizakmyuxmcarhkypj.supabase.co";
var SUPABASE_KEY = "sb_publishable_nBZk7vzIcGkiMutC4NjBlA_P1lSVHZC";
var OVERLAP_SEC = 30 * 60; // 늦게 도착/검색되는 메일을 위해 겹쳐서 다시 확인. 중복은 메일 ID로 DB가 걸러냄

/** 5분마다 자동 실행 */
function processReservationMails() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var props = PropertiesService.getScriptProperties(), last = Number(props.getProperty("LAST_OK"));
    if (!last) throw new Error("install()을 먼저 실행하세요");
    var cache = CacheService.getScriptCache(), startedAt = Math.floor(Date.now() / 1000), since = last - OVERLAP_SEC;
    var mails = findMessages_("after:" + since + " from:(" + SENDERS.join(" OR ") + ")", 500)
      .filter(function (m) { return m.getDate().getTime() / 1000 >= since && SENDERS.indexOf(address_(m)) >= 0; });
    mails.forEach(function (m) {
      if (cache.get(m.getId())) return;
      var result = send_(m); // 통신 실패 시 예외 → LAST_OK가 그대로라 다음 실행에서 재시도
      if (/^review/.test(result)) m.star(); // 사람이 확인할 메일은 Gmail 별표
      cache.put(m.getId(), "1", 21600);
      console.log(result);
    });
    props.setProperty("LAST_OK", String(startedAt));
  } finally {
    lock.releaseLock();
  }
}

/** 최초 1회 실행: 최근 60일 메일부터 처리 시작 (이미 처리한 메일은 건너뜀) */
function install() {
  config_("INGEST_TOKEN");
  uninstall();
  PropertiesService.getScriptProperties().setProperty("LAST_OK", String(Math.floor(Date.now() / 1000) - 60 * 86400));
  ScriptApp.newTrigger("processReservationMails").timeBased().everyMinutes(5).create();
}

/** 연동 중지 */
function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "processReservationMails") ScriptApp.deleteTrigger(t);
  });
}

/** 미리보기: DB에 저장하지 않고 최근 7일 메일의 발신 주소와 해석 결과만 표시 (이름·전화번호는 가림) */
function previewRecent() {
  findMessages_('newer_than:7d (subject:"네이버 예약" OR 캐치테이블)', 30).forEach(function (m) {
    console.log(address_(m) + " | " + m.getSubject() + "\n" + JSON.stringify(maskEvent_(parseReservationMail(m.getSubject(), m.getPlainBody()))));
  });
}
/**
 * 진단: DB에 저장하지 않음.
 * 1) 본문에 "테스트"가 있는 메일만 종류별로 하나씩 원문 구조를 표시 (전화번호 가림)
 * 2) 네이버 메일의 예약상품·결제상태 종류만 모아서 표시 (고객 정보 없음)
 */
function diagnose() {
  var seen = {}, kinds = {};
  findMessages_("newer_than:7d from:(" + SENDERS.join(" OR ") + ")", 100).forEach(function (m) {
    var cells = toCells_(m.getPlainBody()), naver = address_(m) === SENDERS[0];
    if (naver) {
      var kind = ["예약상품", "결제상태", "결제수단"].map(function (l) { return l + "=" + field_(cells, l, NAVER_LABELS.concat("요청사항", "취소사유")).slice(0, 40); }).join(" / ");
      kinds[kind] = (kinds[kind] || 0) + 1;
    }
    var type = address_(m) + (/취소/.test(m.getSubject()) ? " 취소" : /변경/.test(m.getSubject()) ? " 변경" : " 신규");
    if (seen[type] || !/테스트/.test(m.getPlainBody())) return;
    seen[type] = true;
    console.log("[" + type + "] " + JSON.stringify(cells.slice(0, 70).map(function (c) { return hidePhone_(c).slice(0, 150); })));
  });
  console.log(JSON.stringify(kinds, null, 1));
}
function hidePhone_(s) { return String(s || "").replace(/\+?\d{2,4}[\s.-]?\d{3,4}[\s.-]\d{4}|01\d{8,9}/g, "(번호 가림)"); }
function maskEvent_(ev) {
  if (ev.name) ev.name = ev.name.charAt(0) + "**";
  if (ev.phone) ev.phone = hidePhone_(ev.phone);
  if (/\|/.test(ev.externalId)) ev.externalId = "(가림)"; // 전화번호가 들어간 임시 번호
  ev.memo = hidePhone_(ev.memo);
  ev.cancelReason = hidePhone_(ev.cancelReason);
  return ev;
}

// 대화(스레드)로 묶여 있어도 안의 메일을 하나씩 꺼내 오래된 순으로 처리
function findMessages_(query, max) {
  var out = [];
  for (var at = 0; at < max; at += 100) {
    var threads = GmailApp.search(query, at, Math.min(100, max - at));
    GmailApp.getMessagesForThreads(threads).forEach(function (ms) { out = out.concat(ms); });
    if (threads.length < 100) break;
  }
  return out.sort(function (a, b) { return a.getDate() - b.getDate(); });
}
function send_(m) {
  var event = parseReservationMail(m.getSubject(), m.getPlainBody());
  event.subject = m.getSubject();
  event.receivedAt = m.getDate().toISOString();
  var res = UrlFetchApp.fetch(SUPABASE_URL + "/rest/v1/rpc/ingest_reservation_mail", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY },
    payload: JSON.stringify({ p_token: config_("INGEST_TOKEN"), p_message_id: m.getId(), p_event: event })
  });
  if (res.getResponseCode() !== 200) throw new Error("Supabase 오류 " + res.getResponseCode() + ": " + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}
function address_(m) {
  var from = m.getFrom(), hit = from.match(/<([^<>]+)>\s*$/);
  return (hit ? hit[1] : from).trim().toLowerCase();
}
function config_(key) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw new Error("스크립트 속성 " + key + "을(를) 입력하세요");
  return v;
}
