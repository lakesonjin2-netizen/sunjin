/* AI 비서실 — 공개 설정
 *
 * 여기에는 절대 비밀값을 넣지 마세요.
 * RELAY_SHARED_KEY·세션 키는 Render 서버의 환경변수에만 둡니다.
 * 아래 두 값은 공개되어도 되는 값입니다.
 */
window.AI_OFFICE_CONFIG = {
  // Google Cloud Console > 사용자 인증 정보 > OAuth 클라이언트 ID(웹)
  // 예: "1234567890-abcdefghijklmnop.apps.googleusercontent.com"
  GOOGLE_CLIENT_ID: "358227763757-4f89ioejqt90h7suos4kfb93sa53maq4.apps.googleusercontent.com",

  // Render 에 배포한 relay 주소 (끝에 / 없이)
  // 예: "https://ai-office-relay.onrender.com"
  RELAY_URL: "https://ai-office-relay-b36m.onrender.com",

  // 폴링 간격 (ms)
  DIRECTIVE_POLL_MS: 25000,
  ROOM_POLL_MS: 28000,
};
