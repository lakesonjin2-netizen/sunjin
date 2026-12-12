# 배포 상태 · 갱신 방법

## 지금 상태 (2026-12-13)

- 사이트: <https://lakesonjin2-netizen.github.io/sunjin/>
- Pages 게시 브랜치: **`gh-pages`** (`/` 루트, legacy 빌드)
- 소스 브랜치: **`main`** — 두 브랜치 내용은 같은 커밋(`381b2f3`)에서 출발했습니다.

### 왜 `main`이 아니라 `gh-pages`인가

GitHub 앱(Pickle) 연동에는 Pages API 권한이 없어 `POST /repos/{owner}/{repo}/pages`가
`403 Resource not accessible by integration`으로 거절됩니다. 대신 `gh-pages` 브랜치를
푸시하면 Pages가 자동으로 켜지고 그 브랜치를 게시합니다. 소스 브랜치를 바꾸는
`PUT .../pages`도 같은 이유로 막힙니다.

## 갱신 방법

`main`만 푸시하면 사이트는 바뀌지 않습니다. 두 브랜치를 함께 올려 주세요.

```bash
git push origin main
git push origin main:gh-pages
```

## 소스를 `main`으로 바꾸고 싶을 때 (선택, 2클릭)

저장소 → Settings → Pages → Build and deployment → Source:
**Deploy from a branch** → Branch: **`main`** / **`/ (root)`** → Save.
그 뒤로는 `main` 푸시만으로 배포되며, `gh-pages` 브랜치는 지워도 됩니다.

## 사이트가 실제로 동작하려면

`config.js`의 두 값이 채워져야 로그인 게이트가 열립니다(현재는 비어 있어
"설정이 아직 비어 있어요" 안내가 뜹니다).

- `GOOGLE_CLIENT_ID`: Google Cloud Console > 사용자 인증 정보 > OAuth 클라이언트(웹).
  승인된 JavaScript 원본에 `https://lakesonjin2-netizen.github.io` 를 추가해야 합니다.
- `RELAY_URL`: 릴레이 서버 주소. 2026-12-13 기준 `ai-office-relay` 저장소는 Render에
  아직 배포되지 않았습니다(`https://ai-office-relay.onrender.com`은 릴레이 API가 아닌
  다른 응답만 돌려줌). Render Blueprint 배포 후 주소를 넣으세요.

두 값은 공개되어도 되는 값이며, `RELAY_SHARED_KEY`·세션 키 같은 비밀값은 이 저장소에
절대 넣지 않습니다(서버 환경변수에만).
