# 예약 메일 연동 (네이버 예약 · 캐치테이블)

Gmail → Google Apps Script(5분마다) → Supabase → 대시보드

> **이 저장소는 공개 상태입니다.** 토큰, 비밀번호, 실제 고객 메일을 이 폴더에 올리지 마세요.

> **`install()`은 대시보드 저장 방식을 고친 뒤 실행하세요.** 현재 `index.html`은 저장할 때 예약 전체를 덮어써서, 메일로 반영된 취소·변경이 되돌려질 수 있습니다.

## 1단계: 미리보기 (DB에 저장하지 않음)
1. 예약 메일을 받는 Gmail 계정으로 https://script.google.com 에서 새 프로젝트를 만듭니다.
2. `Parser.js`와 `Main.js`의 내용을 각각 스크립트 파일로 붙여넣습니다.
3. `previewRecent`를 실행하고 Gmail 권한을 허용합니다.
4. 실행 로그에서 발신 주소와 해석 결과를 확인합니다. `"kind": "unparsed"`면 `reason`에 이유가 나옵니다.

## 2단계: 실제 연동
1. Supabase SQL Editor에서 `setup.sql` 전체를 실행하고, 표시된 `INGEST_TOKEN`을 복사합니다.
2. Apps Script의 프로젝트 설정 → 스크립트 속성에 다음을 입력합니다.
   - `SUPABASE_URL`, `SUPABASE_KEY`: `index.html`에 있는 주소와 공개용 키
   - `INGEST_TOKEN`: 위에서 복사한 값
   - `ALLOWED_SENDERS`: 미리보기에서 확인한 진짜 발신 주소(쉼표로 구분). 다른 주소에서 온 메일은 무시합니다.
3. `install`을 실행합니다. 그 이후에 온 메일부터 처리합니다. 멈출 때는 `uninstall`을 실행합니다.

## 처리 규칙
- **변경:** 네이버는 변경하면 예약번호가 바뀌므로, 기존 예약을 찾아 새 번호로 이어 줍니다. 날짜·시간·인원은 새 값으로 바꾸고, 오리 수량과 직원이 고친 칸은 유지합니다.
- **취소:** 삭제하지 않고 '취소' 상태로 바꿉니다.
- **중복:** 메일 하나하나의 ID로 구분하므로 Gmail에서 대화로 묶여 있어도 됩니다.
- **확인 필요:** 해석하지 못했거나 짝이 되는 예약이 없는 메일은 Gmail에서 별표가 붙습니다. 기록은 `select * from private.mail_ingest_log where result like 'review%'`로 봅니다.

- **오리:** 북경오리 대(大)는 1마리, 소(小)는 0.5마리로 계산합니다.
- **예약금:** 네이버 결제완료는 '입금완료', 환불완료는 '환불완료'로 표시합니다.

## 테스트
`node integrations/mail/test.js`
