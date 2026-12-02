# N빵 정산 앱

[![CI](https://github.com/ah0-say/term-project/actions/workflows/ci.yml/badge.svg)](https://github.com/ah0-say/term-project/actions/workflows/ci.yml)

초급프로젝트 Term Project. 이벤트(여행 등) 단위로 지출을 모아 사람별 송금 내역을 계산하는 앱이다.
상세 명세는 [docs/SPEC.md](docs/SPEC.md)를 따른다.

스택: React + Vite + TypeScript, Firebase Authentication과 Firestore, Vitest.

## 로컬 실행

필요한 것: Node.js 22 (Vite 8 요구사항). 에뮬레이터를 쓰려면 Java 21 이상도 필요하다.

```bash
npm ci                 # 설치
npm run dev            # 개발 서버 실행
npm run build          # 타입 검사와 빌드
npm run lint           # oxlint
npm test               # Vitest (src/domain 단위 테스트)
```

Firebase 설정은 `.env.local`에 둔다. 이 파일은 커밋하지 않는다.

```
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
```

`.env.local`이 없어도 `npm run lint`, `npm run build`, `npm test`는 통과한다. 테스트는 Firebase를 쓰지 않고, 빌드는 값을 번들에 넣을 뿐 연결하지 않는다.
그래서 CI에는 Firebase 환경 변수를 넣지 않는다.

### 에뮬레이터

Firestore Rules를 에뮬레이터로 확인한다. Java가 `PATH`에 있어야 한다.

```bash
npx firebase emulators:exec --only firestore --project demo-nbbang-ci "npm run test:rules --if-present"
```

에뮬레이터가 시작하면서 `firestore.rules`를 읽으므로 문법 오류가 있으면 이 단계에서 실패한다.

## CI

[.github/workflows/ci.yml](.github/workflows/ci.yml)이 push와 pull request마다 실행된다.

| job | 내용 |
|---|---|
| build-and-test | `npm ci`, `npm run lint`, `npm run build`, `npm test` |
| rules-emulator | Java 21 설치 후 Firestore 에뮬레이터에서 Rules 로드 확인 (Java와 firebase-tools 필요) |

### 알려진 한계

- **Rules 테스트 코드가 아직 없다.** `tests/rules`와 `test:rules` 스크립트가 없어서, `rules-emulator` job은 Rules 파일이 에뮬레이터에 로드되는지만 확인한다. 허용과 거절 케이스(SPEC 7절)는 아직 자동 검증되지 않는다.
- **`rules-emulator` job은 아직 GitHub Actions에서 실행해 보지 못했다.** 작성자의 PC에 Java가 없어 에뮬레이터를 로컬에서도 돌려 보지 못했다. 첫 실행이 실패하면 아래 항목을 먼저 의심한다. 해결 여부는 첫 실행 결과로 확인해 이 절을 고친다.
  - 에뮬레이터 jar 다운로드 실패(네트워크)
  - `--project`로 준 demo 프로젝트 ID와 `firebase.json` 설정 충돌
  - `firestore.rules` 문법 오류
- `npm run lint`는 `set-state-in-effect` 경고가 있지만 경고라서 CI를 실패시키지 않는다.
