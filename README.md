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

### 에뮬레이터 Rules 테스트

**Java 21 이상이 필요하다.** Firebase 에뮬레이터는 Java로 실행되므로 `java -version`이 동작해야 한다.
Java가 없으면 `Could not spawn java -version` 오류로 실패한다.

```bash
npm run test:rules
```

`firebase.json`의 에뮬레이터 설정(auth 9099, firestore 8080)으로 에뮬레이터를 띄우고 `tests/rules`의 Vitest 테스트를 실행한 뒤 종료한다.
프로젝트 ID는 `demo-nbbang`이라 로그인이나 실제 Firebase 프로젝트가 필요 없다. 8080, 9099 포트가 비어 있어야 한다.
테스트 이름은 `[역할] 동작 → 허용/거절` 형식이다. `npm test`에는 포함되지 않는다.

## CI

[.github/workflows/ci.yml](.github/workflows/ci.yml)이 push와 pull request마다 실행된다.

| job | 내용 |
|---|---|
| build-and-test | `npm ci`, `npm run lint`, `npm run build`, `npm test` |
| rules-emulator | Java 21 설치 후 `npm run test:rules` (Java와 firebase-tools 필요) |

### 알려진 한계

- **`rules-emulator` job은 아직 GitHub Actions에서 실행해 보지 못했다.** 작성자의 PC에 Java가 없어 에뮬레이터를 로컬에서도 돌려 보지 못했다. 첫 실행이 실패하면 아래 항목을 먼저 의심한다. 해결 여부는 첫 실행 결과로 확인해 이 절을 고친다.
  - 에뮬레이터 jar 다운로드 실패(네트워크)
  - `--project`로 준 demo 프로젝트 ID와 `firebase.json` 설정 충돌
  - `firestore.rules` 문법 오류
- `npm run lint`는 `set-state-in-effect` 경고가 있지만 경고라서 CI를 실패시키지 않는다.

## 배포 (JCloud)

- 서비스 주소: http://s.jedutools.io:23233
- 인스턴스: JCloud students 프로젝트, Ubuntu 24.04, micro(2 vCPU, 2GB), 내부 IP 10.0.3.233
- 웹 서버: nginx가 `/var/www/html`의 빌드 결과물(`dist`)을 80번 포트로 제공한다.
- 외부 포트: [JCloud 포트 가이드](https://jhelper.jedutools.io/JCloud/2PortGuide) 규칙(서비스 번호 + 내부 IP 셋째 자리 + 넷째 자리)에 따라
  HTTP(80)는 `s.jedutools.io:23233`, SSH는 `s.jedutools.io:13233`이다.

### 재배포

`ah0say` 최신 상태에서 빌드해 서버로 올린다.

```bash
# 로컬
git switch ah0say && git pull
npm ci
npm run build
scp -i <키파일.pem> -P 13233 -r dist ubuntu@s.jedutools.io:~/

# 서버 (ssh -i <키파일.pem> -p 13233 ubuntu@s.jedutools.io)
sudo rm -rf /var/www/html/* && sudo cp -r ~/dist/* /var/www/html/
```

키 파일(.pem)과 테스트 계정 정보는 저장소에 넣지 않는다(LMS 제출란에만 적는다).

### 배포 환경 설정

- Firebase Authentication의 승인된 도메인에 `s.jedutools.io`를 추가했다(포트는 넣지 않는다).
- 라우팅은 HashRouter(`/#/...`)라서 새로고침해도 nginx가 항상 `index.html`을 돌려주므로 서버 fallback 설정이 필요 없다.
- 배포 주소에서 로그인, 로그아웃, 새로고침 후 데이터 유지, 초대 링크 참여, 비멤버 접근 거절을 직접 확인했다.
