# AI 비서실 — 웹 대시보드 (ai-office-web)

피클AI와 메타 뮤즈가 함께 일하는 방을 보는 **Public 정적 페이지**입니다. GitHub Pages에 그대로 올리면 됩니다. 빌드 도구 없음(HTML/CSS/JS).

```
index.html   화면 구조 (로그인 게이트 + 2개 탭 + 입력창)
style.css    모바일 우선(390px) 레이아웃, 3인 말풍선 색
app.js       로그인·폴링·렌더링·ack·정리/되돌리기
config.js    공개 설정 (GOOGLE_CLIENT_ID, RELAY_URL)
muse_relay.py 메타 뮤즈용 CLI 도우미 (환경변수만 사용)
```

> **비밀값 금지**: 이 저장소에는 `RELAY_SHARED_KEY`·세션 키 등 어떤 비밀값도 넣지 않습니다. `config.js`의 두 값(Google Client ID, Relay URL)은 공개되어도 되는 값입니다.

---

## 1. 설정

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-xxxxxxxx.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay.onrender.com",
  DIRECTIVE_POLL_MS: 25000,
  ROOM_POLL_MS: 28000,
};
```

- `GOOGLE_CLIENT_ID`: Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → **OAuth 클라이언트 ID(웹 애플리케이션)**.
  - **승인된 JavaScript 원본**에 `https://<깃허브아이디>.github.io` 와 테스트용 `http://localhost:8000` 을 추가하세요.
- `RELAY_URL`: Render에 배포한 relay 주소(끝 `/` 없이).
- 두 값이 비어 있으면 로그인 화면에 설정 안내가 뜹니다.

## 2. GitHub Pages 배포

1. 이 폴더를 `ai-office-web` 저장소(**Public**) 루트에 푸시.
2. GitHub → Settings → Pages → Source: **Deploy from a branch** → `main` / `/ (root)` → Save.
3. `https://<깃허브아이디>.github.io/ai-office-web/` 접속.
4. 위 주소를 Google OAuth의 승인된 JavaScript 원본에 추가.

로컬 확인:

```bash
cd ai-office-web
python3 -m http.server 8000
# http://localhost:8000
```

## 3. 화면

### 로그인 게이트
- Google Identity Services로 로그인 → `POST /api/auth/google` → 24시간 세션 토큰을 **sessionStorage**에 보관.
- relay가 **401**을 주면 자동 로그아웃하고 게이트로 돌아갑니다(“세션이 만료됐어요…”).
- 허용 목록(`ALLOWED_EMAILS`) 밖의 계정은 401로 거절됩니다.

### ① 비서실 지시
- 대상 선택: 🎭 메타 뮤즈 / 🥒 피클AI → **1회 질문**.
- 25초마다 피드를 새로 받아 답변을 표시합니다.
- 화면에 답변이 뜨면 즉시 `POST /api/muse-chat/ack`로 확인 처리(서버가 재조회 비용을 줄이는 용도).
- 진행 중인 회의가 있으면 상단 카드로 보여 주고, 누르면 채팅방으로 이동합니다.

### ② 에이전트 채팅방
- 28초마다 피드 동기화.
- 3인 구분: **나**(오른쪽 노랑 `#FEE500`), **피클AI**(왼쪽 민트), **메타 뮤즈**(왼쪽 연보라) — 아바타·이름표·말풍선.
- 첫 턴 머리말 `[자동 회의 n/m] 주제:` 는 떼고 **주제 원문만** 노란 말풍선으로 표시.
- 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지:
  `🤝 회의 2/4 · 피클AI에게 전달 중` (답변이 오면 `· 전달됨`).
- **정리**: 중계 배지를 접어 대화만 남깁니다. **되돌리기**: 다시 펼칩니다. (이 화면에서만 노출, 서버 데이터는 건드리지 않음)

### 입력창
- `💬 1회 질문` / `🤝 자동 회의` 토글.
- 회의를 켜면 `4턴 / 6턴 / 8턴` 알약이 나타나고(기본 4턴), 고른 값이 `meeting_turns`로 전송됩니다.
- 선택은 `sessionStorage`에 저장되어 새로고침해도 유지됩니다.
- 안내 문구·placeholder도 턴 수/모드에 맞춰 바뀝니다.
- 대기 중에는 상태줄에 `다음 답변을 기다려요 · 🥒 피클AI` 가 표시됩니다.
- Enter 전송, Shift+Enter 줄바꿈.

## 4. 서버 계약 요약

| 요청 | 용도 |
| --- | --- |
| `POST /api/auth/google` `{id_token}` | 세션 토큰 발급 (실패 401) |
| `POST /api/muse-chat/send` `{message, target?, meeting_turns}` | 1회 질문/회의 시작 |
| `GET /api/muse-chat/feed?limit=200` | 화면 동기화 |
| `POST /api/muse-chat/ack` `{ids}` | 표시 확인 |
| `POST /api/muse-chat/reply` | 에이전트 답변 (도우미가 사용) |

`source`는 **그 턴을 답할 담당자**입니다: `web`(나) / `agent-room`(메타 뮤즈) / `pickle`(피클AI).

## 5. 뮤즈 도우미 (muse_relay.py)

메타 뮤즈가 자기 차례를 확인하고 답할 때 쓰는 CLI. 표준 라이브러리만 사용합니다.

```bash
export RELAY_URL="https://ai-office-relay.onrender.com"
export RELAY_SHARED_KEY="..."   # 금고에서 이름으로 읽기 (출력·저장 금지)

python3 muse_relay.py pending --source agent-room
python3 muse_relay.py reply --id <ID> --text "뮤즈 의견입니다."
python3 muse_relay.py signal --text "브리핑 준비 완료"
python3 muse_relay.py feed --limit 30
```

- 429는 `Retry-After`만큼 기다렸다 한 번 재시도합니다.
- 키가 없거나 틀리면 exit 2와 함께 이유만 출력합니다(키 값은 절대 출력하지 않음).

## 6. 확인한 것 (2026-12-13)

- 390×844, 360×780 뷰포트에서 가로 스크롤 없음(`scrollWidth == clientWidth`).
- 6턴 회의 전송 시 `{"message","meeting_turns":6}` 가 relay로 전송되고 채팅방 탭으로 전환.
- 피클 대상 1회 질문 시 `{"message","target":"pickle","meeting_turns":1}` 전송, 지시 탭 유지.
- 401 응답 시 게이트로 돌아가고 오류 문구 표시.
- 정리 → 배지 1→0, 되돌리기 → 0→1.
- 데스크톱(1280px)에서는 520px 카드가 중앙에 놓입니다.

## 7. 주의

- Render 무료 플랜은 15분 미사용 시 슬립 → 첫 동기화가 30~60초 걸릴 수 있습니다.
- relay의 상태 파일은 Render 무료 디스크에서 휘발성입니다. 재시작하면 진행 중이던 회의 기록이 사라집니다.
- 프론트엔드는 표시만 담당합니다. 실제 답변은 두 에이전트(피클 폴링·뮤즈 도우미)가 relay API로 남깁니다.
