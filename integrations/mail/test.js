// 실행: node integrations/mail/test.js   (이름·번호는 모두 가짜입니다)
const assert = require("node:assert");
const { test } = require("node:test");
const { parseReservationMail: parse } = require("./Parser.js");
const N = {
  new: ["[네이버 예약] 연경 연희점 새로운 예약이 확정 되었습니다.", "연경 연희점\n\n새로운 예약이 확정 되었습니다.\n\n예약내역을 확인해 보세요.\n\n예약자명\t김*수님\n\n예약신청 일시\t2026.12.28. 21:17:35\n\n예약내역\n\n예약번호\t1000000001 네이버 페이\n\n예약상품\t룸 예약\n\n이용일시\t2026.12.31.(목) 오후 1:00, 4명 (성인4)\n\n결제상태\t결제완료\n\n결제수단\t네이버페이 머니\n\n결제금액\t성인(4) 0원 + 식사이용권(4)100,000원 = 100,000원\n\n요청사항\t땅콩 알레르기\n\n인원 추가될 수 있어요. 본관 말고 연희점 맞죠?"],
  change: ["[네이버 예약] 동화마을 연경 고객님이 예약을 변경 하셨습니다.", "동화마을 연경\n고객님이 예약을 변경 하셨습니다.\n변경내역을 확인해보세요.\n예약자명\t박*수님\n예약변경 일시\t2026.12.28. 21:14:04\n신규예약내역\n예약번호\t1000000003\n예약상품\t일반석\n이용일시\t2026.12.30.(수) 오후 7:30, 5명\n결제상태\t-\n결제수단\t-\n결제예상금액\t0원\n요청사항\t테스트 입니다.\n예약취소내역\n예약번호\t1000000002\n예약상품\t일반석\n이용일시\t2026.12.29.(화) 오전 11:00, 4명\n결제상태\t-\n결제수단\t-\n결제예상금액\t0원\n요청사항\t테스트 입니다."],
  cancel: ["[네이버 예약] 연경 연희점 고객님이 예약을 취소하셨습니다.", "연경 연희점\n고객님이 예약을 취소 하셨습니다.\n예약취소내역을 확인해 보세요.\n예약자명\t박*수님\n예약신청 일시\t2026.12.28. 21:34:39\n예약취소 일시\t2026.12.28. 21:35:30\n예약취소내역\n예약번호\t1000000004 네이버 페이\n예약상품\t룸 예약\n이용일시\t2027.01.29.(금) 오후 8:30, 5명 (성인3, 어린이1, 영유아1)\n결제상태\t환불완료\n결제수단\t신용카드 간편결제\n환불금액\t100,000원\n환불수수료\t0원(결제금액의 0%)\n결제금액\t성인(3) 0원 + 어린이(1) 0원 + 영유아(1) 0원 + 식사이용권(4)100,000원 + 북경오리(大) 예약(1)0원 + 북경오리(小) 예약(1)0원 = 100,000원\n취소사유\t테스트입니다."]
};
const C = (m) => `차이나타운 연경 본관 담당자님!\n캐치테이블에서 ${m}.\n예약정보\n날짜\t2026년 12월 30일(수)\t시간\t오후 5:00\n인원\t2명\t테이블타입\t홀(홀 2)\n요청사항\t테스트입니다!\n고객정보\n이름\t홍길동(신규)\n전화번호\t010-0000-0000`;
const has = (got, want) => assert.deepStrictEqual(Object.fromEntries(Object.keys(want).map((k) => [k, got[k]])), want, JSON.stringify(got));

test("네이버 확정", () => has(parse(...N.new), { kind: "new", branch: "서울 연희점", externalId: "1000000001", name: "김*수", date: "2026-12-31", time: "13:00", pax: 4, kids: 0, room: "룸요청", deposit: 100000, paymentStatus: "paid", menu: "식사이용권 4", duck: 0, memo: "땅콩 알레르기\n인원 추가될 수 있어요. 본관 말고 연희점 맞죠?" }));
test("네이버 변경", () => has(parse(...N.change), { kind: "change", branch: "인천 신관", externalId: "1000000003", previousId: "1000000002", date: "2026-12-30", time: "19:30", pax: 5, room: "일반", deposit: 0, paymentStatus: "unpaid", memo: "테스트 입니다." }));
test("네이버 취소", () => has(parse(...N.cancel), { kind: "cancel", branch: "서울 연희점", externalId: "1000000004", date: "2027-01-29", time: "20:30", pax: 5, kids: 2, deposit: 100000, paymentStatus: "refunded", menu: "식사이용권 4, 북경오리(大) 1, 북경오리(小) 1", duck: 1.5, memo: "", cancelReason: "테스트입니다." }));
test("캐치테이블 신규/취소는 같은 예약으로 연결", () => {
  const a = parse("", C("신규예약이 접수되었습니다")), b = parse("", C("예약이 취소되었습니다"));
  has(a, { kind: "new", branch: "인천 본관", name: "홍길동", phone: "010-0000-0000", date: "2026-12-30", time: "17:00", pax: 2, room: "홀", memo: "테스트입니다!" });
  assert.equal(b.kind, "cancel"); assert.equal(a.externalId, b.externalId);
});
test("표의 칸이 줄바꿈이나 공백으로 풀려도 같은 결과", () => {
  for (const [s, b] of Object.values(N)) { assert.deepStrictEqual(parse(s, b.replace(/\t/g, "\n")), parse(s, b)); assert.deepStrictEqual(parse(s, b.replace(/\t/g, " ")), parse(s, b)); }
  assert.deepStrictEqual(parse("", C("신규예약이 접수되었습니다").replace(/\t/g, "\r\n\r\n")), parse("", C("신규예약이 접수되었습니다")));
});
test("실제 네이버 원문(HTML 주석 포함)", () => {
  const body = (h, tail) => `<!-- 핵 --> <!--[if (gte mso 9)|(IE)]> <table> <tr> <td width="595"> <![endif]-->\n동화마을 연경\n${h}\n<!-- 고객 -->\n예약자명 박*수님\n예약신청 일시 2026.12.28. 21:12:34\n<!--// 고객 --> <!-- 예약 상품 정보 -->\n${tail}\n<!--// 예약 상품 정보 --> <!-- 버튼 -->\n자세히 보기\n스마트플레이스\n<!-- footer--> 본 메일은 발신전용입니다.`;
  const info = "예약번호 1000000005\n예약상품 북경오리(北京烤鸭)(코스 또는 단품)\n이용일시 2026.12.29.(화) 오전 11:00, 4명\n결제상태 -\n결제수단 -\n결제예상금액 북경오리(한마리)(1)90,000원 = 90,000원\n<!-- 현장결제 --> 매장방문결제\n<!-- //현장결제 --> ";
  has(parse("[네이버 예약] 동화마을 연경 새로운 예약이 확정 되었습니다.", body("새로운 예약이 확정 되었습니다.", "예약내역\n" + info + "요청사항 창가 부탁\n땅콩 알레르기")), { kind: "new", memo: "창가 부탁\n땅콩 알레르기", deposit: 0, paymentStatus: "unpaid", duck: 1, menu: "북경오리(한마리) 1", room: "" });
  has(parse("[네이버 예약] 동화마을 연경 고객님이 예약을 취소하셨습니다.", body("고객님이 예약을 취소 하셨습니다.", "예약취소내역\n" + info + "취소사유 일정 변경")), { kind: "cancel", cancelReason: "일정 변경", memo: "" });
});
test("실제 캐치테이블 원문(별표, 예약번호 링크)", () => {
  const body = (h, memo) => `차이나타운 연경 본관 담당자님!\n\n캐치테이블에서 ${h}되었습니다.\n*예약정보*\n\n*날짜* 2026년 12월 30일(수) *시간* 오후 8:00\n*인원* 6명 *테이블타입* 홀(3층 홀 13)\n------------------------------\n*요청사항* ${memo}\n*메뉴* 북경오리 한마리 X6\n*예약금*\n*예약 등록* 2026년 12월 28일 오후 9:19\n*고객정보*\n*이름* 홍길동(신규)\n*전화번호* 010-0000-0000 *이메일*\n*고객메모*\n\n예약 확정하러 가기\n<https://x.test/a?d=61>\n관리자 페이지로 이동하며 로그인이 필요합니다.\n예약 상세 내역은 *캐치테이블 매장용 앱* 또는 * 레스토랑 관리자 페이지\n<https://manager.tablenote.co/reserv/view?seq=100000001>*에서 확인하실 수 있습니다.\n감사합니다.`;
  has(parse("예약 접수 알림", body("*신규예약*이 접수", "메뉴 추가할게요\n인원 늘 수 있어요")), { kind: "new", branch: "인천 본관", externalId: "100000001", date: "2026-12-30", time: "20:00", pax: 6, room: "홀", name: "홍길동", phone: "010-0000-0000", memo: "메뉴 추가할게요\n인원 늘 수 있어요", menu: "북경오리 한마리 X6", duck: 6, deposit: 0 });
  has(parse("예약 취소 요청 알림", body("예약이 *취소*", "")), { kind: "cancel", externalId: "100000001", memo: "" });
});
test("북경오리 한마리/반마리", () => {
  assert.equal(parse(N.new[0], N.new[1].replace("식사이용권(4)100,000원", "북경오리(한마리) (2)90,000원 + 북경오리(반마리)(1)50,000원")).duck, 2.5);
});
test("캐치테이블은 제목으로도 종류를 구분", () => {
  assert.equal(parse("예약 접수 알림", C("안내")).kind, "new"); assert.equal(parse("예약 취소 요청 알림", C("안내")).kind, "cancel");
});
test("오전/오후 12시", () => {
  for (const [a, b] of [["오후 12:30", "12:30"], ["오전 12:30", "00:30"]]) assert.equal(parse(N.new[0], N.new[1].replace("오후 1:00", a)).time, b);
});
test("모르는 메일은 추측하지 않음", () => {
  assert.equal(parse("", C("예약이 변경되었습니다")).kind, "unparsed");
  assert.equal(parse("[네이버 예약] 연경 연희점 새 리뷰", "x").kind, "unparsed");
  assert.equal(parse(N.new[0].replace("연희점", ""), N.new[1].replace("연경 연희점", "연경")).kind, "unparsed");
  assert.equal(parse(N.new[0], N.new[1].replace("오후 1:00", "")).kind, "unparsed");
});
