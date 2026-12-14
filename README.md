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
| 지출 분할 | 균등분할(나머지는 앞사람부터 1원씩), 직접입력(합계가 총액과 다르면 거부). 지출 한 건은 10,000,000원까지 |
| 지출 취소와 되돌리기 | 지출은 지우지 않고 취소 상태로 바꾼다. 이벤트가 진행 중이면 추가·취소를 되돌릴 수 있다 |
| 정산 시작 | 방장만 할 수 있다. 쌍별 상계(기본) 또는 송금 횟수 줄이기(근사) 중 고른다. 멤버가 2명 이상이고 취소되지 않은 지출이 1건 이상일 때만 버튼이 켜지며, 시작 전에 화면 안에서 한 번 더 확인한다. 계산 결과 송금이 0건이면 바로 완료된다 |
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

## 실행 방법

필요한 것: Node.js 22. `package.json`에는 `engines`가 없고, CI([.github/workflows/ci.yml](.github/workflows/ci.yml))가 Node 22로 실행한다.

```bash
npm ci
cp .env.example .env.local   # 값을 채운다
npm run dev
```

`.env.local`에 넣을 변수는 아래 네 개다. 값은 Firebase 콘솔의 웹 앱 설정에서 확인한다. 이 파일은 `.gitignore`에 포함되어 커밋되지 않는다.

```
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
```

그 밖의 명령: `npm run build`(타입 검사와 빌드), `npm run lint`(oxlint), `npm run preview`(빌드 결과 미리보기).
`.env.local`이 없어도 `npm run lint`, `npm run build`, `npm test`는 통과한다. 그래서 CI에는 Firebase 환경 변수를 넣지 않는다.

## 테스트

| 명령 | 대상 | 필요한 것 |
|---|---|---|
| `npm test` | Vitest 단위 테스트(`src/**/*.test.ts`). 분할·정산 계산, 상태 전이, Command, Composite, Store, Adapter, Facade 등. Firebase에 연결하지 않는다 | Node |
| `npm run test:rules` | `tests/rules`의 Security Rules 테스트. 에뮬레이터(auth 9099, firestore 8080)를 띄워 실행하고 종료한다 | Node, **Java 21 이상** |

- `test:rules`는 프로젝트 ID `demo-nbbang`을 써서 로그인이나 실제 Firebase 프로젝트가 필요 없다. 8080, 9099 포트가 비어 있어야 하고, Java가 없으면 `Could not spawn java -version` 오류로 실패한다.
- `npm test`는 `tests/rules`를 제외한다(`vite.config.ts`).

CI는 push와 pull request마다 두 job을 실행한다.

| job | 단계 |
|---|---|
| build-and-test | Node 22, `npm ci`, `npm run lint`, `npm run build`, `npm test` |
| rules-emulator | Node 22, Java 21(Temurin), `npm ci`, `npm run test:rules` |

## Firestore Rules

- 위치: [firestore.rules](firestore.rules) (`firebase.json`의 `firestore.rules` 항목)
- 배포: `npx firebase deploy --only firestore` (Rules와 `firestore.indexes.json`을 함께 배포한다. 배포할 프로젝트에 로그인한 상태여야 한다)
- 테스트: `tests/rules`의 5개 파일, 77건. 테스트 이름은 `[역할] 동작 → 허용/거절` 형식이다.

| 파일 | 건수 | 내용 |
|---|---|---|
| `outsider.test.ts` | 16 | 비로그인, 비멤버 |
| `member-owner.test.ts` | 24 | 멤버, 방장 |
| `transfers.test.ts` | 17 | 송금 상태 전이 |
| `settled.test.ts` | 10 | 완료 이벤트 읽기 전용 |
| `repositories.test.ts` | 10 | Firestore 저장소 구현체 + Rules |

실행 결과 기록은 [docs/reports/rules-test-result.md](docs/reports/rules-test-result.md)에 있다.

## 폴더 구조

| 경로 | 내용 |
|---|---|
| `src/domain` | 순수 TypeScript. 타입, 분할과 정산 계산, 전략과 Factory Method, 상태 클래스, Command, Composite, 저장소 인터페이스. firebase를 import하지 않는다 |
| `src/data` | Firebase 인스턴스(Singleton), Firestore 저장소 구현체(Repository), 문서↔도메인 변환(Adapter) |
| `src/services` | 정산 서비스 창구(Facade)와 화면이 쓰는 인스턴스 조립 |
| `src/store` | 직접 만든 Store(Observer)와 React 구독 훅 `useStore` |
| `src/ui` | 페이지와 화면 컴포넌트(로그인, 이벤트 목록, 이벤트 상세, 초대 참여, 차수·지출, 정산 시작, 송금) |
| `src/assets` | Vite 템플릿 기본 이미지. 코드에서 참조하지 않는다 |
| `tests/rules` | Firestore Security Rules 에뮬레이터 테스트 |
| `docs` | 명세(`SPEC.md`), 패턴 문서(`patterns/`), 테스트 결과 보고(`reports/`) |

## 디자인 패턴

10종을 적용했다. 코드에는 `// [Pattern: 이름] 역할` 주석으로 참여 요소를 표시했다. 각 문서에 변경 전후 코드와 확인 결과가 있다.

| 패턴 | 적용 위치 | 주요 파일 | 문서 |
|---|---|---|---|
| Singleton | Firebase 인스턴스 | `src/data/firebase.ts` | [Singleton.md](docs/patterns/Singleton.md) |
| State | 이벤트와 송금 상태 | `src/domain/states.ts`, `src/domain/status.ts` | [State.md](docs/patterns/State.md) |
| Repository | Firestore 접근 | `src/domain/repositories.ts`, `src/data/firestoreRepositories.ts`, `src/data/repositories.ts` | [Repository.md](docs/patterns/Repository.md) |
| Adapter | Firestore 문서와 도메인 객체 변환 | `src/data/adapters.ts` | [Adapter.md](docs/patterns/Adapter.md) |
| Strategy | 분할(균등, 직접입력)과 정산(쌍별, 횟수 줄이기) | `src/domain/strategies.ts` | [Strategy.md](docs/patterns/Strategy.md) |
| Factory Method | 분할과 정산 전략 생성 | `src/domain/strategyFactory.ts` | [Factory.md](docs/patterns/Factory.md) |
| Composite | 이벤트, 차수, 지출의 합계와 분담액 | `src/domain/expenseTree.ts` | [Composite.md](docs/patterns/Composite.md) |
| Command | 지출 추가·취소(undo 지원), 송금 확인(undo 미지원) | `src/domain/commands.ts` | [Command.md](docs/patterns/Command.md) |
| Observer | 화면 실시간 갱신 | `src/store/store.ts`, `src/store/useStore.ts` | [Observer.md](docs/patterns/Observer.md) |
| Facade | 정산 서비스 창구 | `src/services/settlementService.ts`, `src/services/services.ts` | [Facade.md](docs/patterns/Facade.md) |

## 역할 분담과 개발 방식

2인 팀이다. A는 인증, 이벤트, 멤버, Rules, 배포와 Singleton, State, Repository, Adapter를, B는 차수, 지출, 계산 로직, Vitest와 Strategy, Factory, Composite, Command를 맡았다. Observer, Facade와 PR 리뷰는 함께 했다(SPEC 8절).

작업은 이슈 → 브랜치(`feat/…`, `fix/…`, `refactor/…`, `docs/…`) → PR 순서로 진행했다. 계산 로직을 순수 함수와 테스트로 먼저 만들고, 한 컴포넌트에 몰아 구현한 베이스라인(`before-refactor` 태그) 이후 패턴별 PR로 리팩터링했다.

## 알려진 한계

- **차수, 지출, 멤버, 이벤트 목록은 새로고침해야 반영된다.** 실시간 반영은 이벤트 문서와 송금 목록만이다. 다른 멤버가 추가한 차수와 지출은 새로고침 후 보인다.
- **실제 송금 연동이 없다.** "송금 완료"와 "받았어요"는 사용자가 직접 누르는 표시일 뿐이다.
- **배포 주소가 http다.** HTTPS가 아니다.
- **UI 자동 테스트가 없다.** 화면 동작은 배포 주소에서 직접 확인했다. 자동 테스트는 도메인·데이터 단위 테스트와 Rules 테스트뿐이다.
- **Rules로 검증할 수 없는 것이 있다.** 정산 시작은 방장만 할 수 있게 제한했지만, Rules는 방장이 계산한 송금 금액이 맞는지, 만든 건수가 `pendingCount`와 같은지 확인할 수 없다. 방장이 송금 0건이라고 주장하며 송금 없이 open→settled로 직행하는 것도 막을 수 없다. 그래서 "멤버 2명 이상, 취소되지 않은 지출 1건 이상" 조건은 화면(버튼 비활성화)과 서비스 계층(`SettlementService.startSettlement`)에서만 검사한다. 이 방어는 앱을 거치지 않고 Firestore에 직접 쓰는 요청은 막지 못한다.
- `npm run lint`는 `set-state-in-effect` 경고가 있다. 경고라서 CI를 실패시키지 않는다.
