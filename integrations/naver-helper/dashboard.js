// 대시보드 화면과 확장 프로그램 사이에서 요청과 결과만 전달한다.
document.documentElement.dataset.naverHelper = "1";
document.documentElement.dataset.catchHelper = "1.7";
chrome.runtime.sendMessage({ type: "hello" }).catch(() => {});
chrome.runtime.onMessage.addListener((msg) => { if (msg?.type === "catch-page") window.postMessage({ type: "catch-fill-page", page: msg.page }, location.origin); });
window.addEventListener("message", async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const catchFill = e.data?.type === "catch-fill-request";
  if (!catchFill && e.data?.type !== "naver-fill-request") return;
  let result;
  try {
    result = await chrome.runtime.sendMessage(catchFill ? { type: "read-catch", plan: e.data.plan, quiet: Boolean(e.data.quiet) } : { type: "read", days: Number(e.data.days) || 0, quiet: Boolean(e.data.quiet) });
  } catch {
    result = { error: "reload" }; // 확장 프로그램이 업데이트된 뒤 대시보드를 새로고침하지 않은 경우
  }
  window.postMessage({ type: catchFill ? "catch-fill-result" : "naver-fill-result", id: e.data.id, result }, location.origin);
});
