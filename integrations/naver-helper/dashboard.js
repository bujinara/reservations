// 대시보드 화면과 확장 프로그램 사이에서 요청과 결과만 전달한다.
document.documentElement.dataset.naverHelper = "1";
window.addEventListener("message", async (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.type !== "naver-fill-request") return;
  let result;
  try {
    result = await chrome.runtime.sendMessage({ type: "read", days: Number(e.data.days) || 0 });
  } catch {
    result = { error: "reload" }; // 확장 프로그램이 업데이트된 뒤 대시보드를 새로고침하지 않은 경우
  }
  window.postMessage({ type: "naver-fill-result", result }, location.origin);
});
