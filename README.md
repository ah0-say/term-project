# N빵 정산 앱

[![CI](https://github.com/ah0-say/term-project/actions/workflows/ci.yml/badge.svg)](https://github.com/ah0-say/term-project/actions/workflows/ci.yml)

여행 같은 이벤트의 지출을 차수별로 모아, 누가 누구에게 얼마를 보내면 되는지 계산하고 송금 확인까지 기록하는 웹 앱이다. 초급프로젝트 Term Project.

## 배포 주소

http://s.jedutools.io:23233

JCloud 인스턴스에서 nginx로 빌드 결과물을 제공한다. HTTPS가 아니라 http 주소다.

<details>
<summary>배포 구성과 재배포 절차</summary>

- 인스턴스: JCloud students 프로젝트, Ubuntu 24.04, micro(2 vCPU, 2GB), 내부 IP 10.0.3.233
- 웹 서버: nginx가 `/var/www/html`의 빌드 결과물(`dist`)을 80번 포트로 제공한다.
- 외부 포트: [JCloud 포트 가이드](https://jhelper.jedutools.io/JCloud/2PortGuide) 규칙에 따라 HTTP(80)는 `s.jedutools.io:23233`, SSH는 `s.jedutools.io:13233`이다.
- Firebase Authentication의 승인된 도메인에 `s.jedutools.io`를 추가했다(포트는 넣지 않는다).
- 라우팅은 HashRouter(`/#/...`)라서 새로고침해도 서버 fallback 설정이 필요 없다.

```bash
# 로컬: ah0say 최신 상태에서 빌드해 서버로 올린다
git switch ah0say && git pull
npm ci
npm run build
scp -i <키파일.pem> -P 13233 -r dist ubuntu@s.jedutools.io:~/

# 서버 (ssh -i <키파일.pem> -p 13233 ubuntu@s.jedutools.io)
sudo rm -rf /var/www/html/* && sudo cp -r ~/dist/* /var/www/html/
```

키 파일(.pem)과 테스트 계정 정보는 저장소에 넣지 않는다(LMS 제출란에만 적는다).

</details>

## 서비스 소개

- **이벤트 > 차수 > 지출.** 이벤트(여행 등) 안에 차수(1차 점심, 2차 카페 등)를 만들고, 차수마다 참여자를 따로 정한다. 지출은 차수에 속한다.
- **정산 계산.** 이벤트의 유효한(취소되지 않은) 지출을 모두 합산해 사람별로 "누구에게 얼마 송금"을 만든다. 금액은 원 단위 정수만 쓴다.
- **송금 2단계 확인.** 보내는 사람이 "송금 완료"를 누르고, 받는 사람이 "받았어요"를 눌러야 한 건이 끝난다.
- **완료 보관함.** 모든 송금 확인이 끝나면 이벤트는 진행 중 목록에서 빠져 완료 보관함으로 옮겨진다. 삭제가 아니며 읽기 전용이다.

상세 명세는 [docs/SPEC.md](docs/SPEC.md)를 따른다.

## 주요 기능

| 기능 | 내용 |
|---|---|
| 로그인, 회원가입 | 이메일과 비밀번호 (Firebase Authentication) |
| 이벤트와 초대 | 이벤트를 만들고 초대 링크(`#/join/{eid}?code=코드`)로 멤버를 받는다. 가입은 이벤트가 진행 중일 때만 된다 |
| 차수와 참여자 | 차수마다 참여자를 따로 고른다 |
| 지출 분할 | 균등분할(나머지는 앞사람부터 1원씩), 직접입력(합계가 총액과 다르면 거부) |
| 지출 취소와 되돌리기 | 지출은 지우지 않고 취소 상태로 바꾼다. 이벤트가 진행 중이면 추가·취소를 되돌릴 수 있다 |
| 정산 시작 | 방장만 할 수 있다. 쌍별 상계(기본) 또는 송금 횟수 줄이기(근사) 중 고른다. 송금이 0건이면 바로 완료된다 |
| 송금 확인 | 보내는 사람 "송금 완료" → 받는 사람 "받았어요". 상태는 되돌릴 수 없다 |
| 실시간 반영 | 이벤트 상태와 송금 목록은 다른 멤버가 바꾸면 새로고침 없이 반영된다 |
| 완료 보관함 | 정산이 끝난 이벤트를 따로 모아 읽기 전용으로 보여 준다 |
| 접근 제한 | 비로그인과 비멤버의 읽기·쓰기는 Firestore Security Rules가 거절한다 |

## 기술 스택

| 구분 | 사용 |
|---|---|
| 화면 | React, TypeScript, Vite, react-router-dom (HashRouter) |
| 인증 | Firebase Authentication (이메일/비밀번호) |
| 데이터 | Cloud Firestore, Firestore Security Rules |
| 테스트 | Vitest, Firebase 에뮬레이터(`@firebase/rules-unit-testing`) |
| CI | GitHub Actions |
| 배포 | JCloud (nginx, 프런트엔드 정적 파일) |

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

- `rules-emulator` job은 2026-12-02 GitHub Actions에서 65/65 통과했고, 2026-12-13 로컬(Windows, Java 21)에서도 75/75 통과했다. 자세한 결과는 [docs/reports/rules-test-result.md](docs/reports/rules-test-result.md)에 있다.
- `npm run lint`는 `set-state-in-effect` 경고가 있지만 경고라서 CI를 실패시키지 않는다.

