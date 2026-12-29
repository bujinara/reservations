/**
 * Gmail → Supabase 예약 연동 (Google Apps Script)
 * 스크립트 속성: SUPABASE_URL, SUPABASE_KEY(공개용 publishable 키), INGEST_TOKEN, ALLOWED_SENDERS(쉼표로 구분)
 */
var OVERLAP_SEC = 30 * 60; // 늦게 도착/검색되는 메일을 위해 겹쳐서 다시 확인. 중복은 메일 ID로 DB가 걸러냄

/** 5분마다 자동 실행 */
function processReservationMails() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    var props = PropertiesService.getScriptProperties(), last = Number(props.getProperty("LAST_OK"));
    if (!last) throw new Error("install()을 먼저 실행하세요");
    var senders = allowedSenders_(), cache = CacheService.getScriptCache(), startedAt = Math.floor(Date.now() / 1000), since = last - OVERLAP_SEC;
    var mails = findMessages_("after:" + since + " from:(" + senders.join(" OR ") + ")", 500)
      .filter(function (m) { return m.getDate().getTime() / 1000 >= since && senders.indexOf(address_(m)) >= 0; });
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

/** 최초 1회 실행: 지금부터 오는 메일만 처리 */
function install() {
  config_("SUPABASE_URL"); config_("SUPABASE_KEY"); config_("INGEST_TOKEN"); allowedSenders_();
  uninstall();
  PropertiesService.getScriptProperties().setProperty("LAST_OK", String(Math.floor(Date.now() / 1000)));
  ScriptApp.newTrigger("processReservationMails").timeBased().everyMinutes(5).create();
}

/** 연동 중지 */
function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "processReservationMails") ScriptApp.deleteTrigger(t);
  });
}

/** 미리보기: DB에 저장하지 않고 최근 7일 메일의 발신 주소와 해석 결과만 표시 */
function previewRecent() {
  findMessages_('newer_than:7d (subject:"네이버 예약" OR 캐치테이블)', 30).forEach(function (m) {
    console.log(address_(m) + " | " + m.getSubject() + "\n" + JSON.stringify(parseReservationMail(m.getSubject(), m.getPlainBody()), null, 1));
  });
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
  var res = UrlFetchApp.fetch(config_("SUPABASE_URL").replace(/\/+$/, "") + "/rest/v1/rpc/ingest_reservation_mail", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: config_("SUPABASE_KEY") },
    payload: JSON.stringify({ p_token: config_("INGEST_TOKEN"), p_message_id: m.getId(), p_event: event })
  });
  if (res.getResponseCode() !== 200) throw new Error("Supabase 오류 " + res.getResponseCode() + ": " + res.getContentText().slice(0, 300));
  return JSON.parse(res.getContentText());
}
function address_(m) {
  var from = m.getFrom(), hit = from.match(/<([^<>]+)>\s*$/);
  return (hit ? hit[1] : from).trim().toLowerCase();
}
function allowedSenders_() {
  return config_("ALLOWED_SENDERS").split(",").map(function (s) { return s.trim().toLowerCase(); }).filter(String);
}
function config_(key) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw new Error("스크립트 속성 " + key + "을(를) 입력하세요");
  return v;
}
