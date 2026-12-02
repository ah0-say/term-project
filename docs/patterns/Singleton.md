# Singleton 패턴: Firebase 인스턴스 (#19)

SPEC 6절 기준: **적용 위치** Firebase 인스턴스 / **인정 조건** 클래스와 getInstance 구조, 중복 생성 방지 / 담당 A.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 클래스 | `FirebaseClient` 클래스가 `FirebaseServices` 인터페이스를 구현 | `src/data/firebase.ts` |
| getInstance 구조 | `static getInstance()`가 유일한 접근 지점. 호출부 5곳이 모두 이 메서드로 인스턴스를 얻음 | `src/data/firebase.ts`, 호출부 5개 파일 |
| 중복 생성 방지 | `private static instance` 보관, `private constructor`, SDK에 기본 앱이 있으면 `getApp()`으로 재사용 | `src/data/firebase.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`before-refactor` 태그, `3caf174`)의 `src/data/firebase.ts` 전체다.

```ts
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
```

호출부 5곳(`App.tsx`, `LoginPage.tsx`, `EventListPage.tsx`, `EventDetailPage.tsx`, `JoinPage.tsx`)이 이 모듈의 상수를 직접 가져다 썼다.

```ts
import { auth, db } from '../data/firebase'
```

### 문제점

`firebase.ts`는 화면 컴포넌트가 아니라 모듈 하나다. 정확히는 "Firebase 인스턴스를 만들고 나눠 주는 일이 모듈의 부수 효과(import 시점 실행)에 몰려 있다"는 문제다.

1. **"하나만 만든다"는 규칙이 코드에 없다.** 인스턴스가 하나인 이유는 ES 모듈이 한 번만 평가되기 때문이다. 이 규칙을 지키는 구조가 없어서, 다른 파일(예: 앞으로 만들 Repository)이 `initializeApp`, `getFirestore`를 다시 불러도 막을 장치가 없다.
2. **접근 지점이 셋으로 흩어져 있다.** `app`은 숨겨져 있고, `auth`와 `db`는 따로 export되는 상수다. 셋이 같은 앱에서 나왔다는 사실이 타입이나 구조로 드러나지 않는다.
3. **import하는 순간 초기화된다.** 초기화 시점을 정할 수 없고, 이 모듈을 import하는 테스트는 실제 SDK 초기화를 피할 방법이 없었다.
4. **모듈이 다시 평가되는 경우를 고려하지 않는다.** 개발 서버 HMR 등으로 모듈이 다시 실행되면 `initializeApp`이 다시 호출된다. 이 상황에서 실제 오류가 났는지는 재현하지 않았다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠(모듈 상수) | ES 모듈 캐시에 의존 | 위 문제 1~4가 남고, SPEC 인정 조건(클래스와 getInstance)을 만족하지 못함 |
| React Context로 주입 | Provider가 인스턴스를 내려 줌 | 인스턴스를 하나로 보장하는 장치는 아님(Provider를 두 번 두면 둘). 컴포넌트 밖(App의 onAuthStateChanged 등)에서 쓰기 불편 |
| 의존성 주입 컨테이너 | 컨테이너가 수명 관리 | 이 규모에 비해 무겁고 새 의존성이 필요 |
| **Singleton 클래스 (선택)** | private 생성자와 static getInstance | 하나만 만든다는 규칙을 코드로 강제하고, 유일한 접근 지점을 둠. SPEC 인정 조건과 일치 |

## 3. 구조도

```mermaid
classDiagram
    class FirebaseServices {
        <<interface>>
        +app: FirebaseApp
        +auth: Auth
        +db: Firestore
    }
    class FirebaseClient {
        -instance: FirebaseClient$
        +app: FirebaseApp
        +auth: Auth
        +db: Firestore
        -constructor()
        +getInstance()$ FirebaseClient
    }
    FirebaseServices <|.. FirebaseClient
    FirebaseClient --> FirebaseClient : instance (자기 자신 1개 보관)
    App ..> FirebaseClient : getInstance().auth
    LoginPage ..> FirebaseClient : getInstance().auth
    EventListPage ..> FirebaseClient : getInstance().auth, db
    EventDetailPage ..> FirebaseClient : getInstance().auth, db
    JoinPage ..> FirebaseClient : getInstance().auth, db
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 주석 |
|---|---|---|
| `FirebaseServices` | 호출부가 아는 모양(app, auth, db) | 인터페이스 |
| `FirebaseClient` | Singleton. Firebase 앱, Auth, Firestore를 한 번만 만든다 | `// [Pattern:Singleton] Singleton` |
| `FirebaseClient.instance` | 유일한 인스턴스 보관소 | `// [Pattern:Singleton] 유일한 인스턴스 보관소` |
| `private constructor()` | 외부 `new` 차단 | `// [Pattern:Singleton] private 생성자` |
| `FirebaseClient.getInstance()` | 유일한 접근 지점. 첫 호출에 생성, 이후 같은 인스턴스 반환 | `// [Pattern:Singleton] 유일한 접근 지점` |
| `App`, `LoginPage`, `EventListPage`, `EventDetailPage`, `JoinPage` | Client. 직접 만들지 않고 getInstance로 얻는다 | `// [Pattern:Singleton] Client` |

협력 흐름은 이렇다.
1. 앱이 시작되면 첫 화면 모듈(예: `LoginPage`)을 평가하면서 `getInstance()`가 처음 호출되고, `FirebaseClient`가 생성된다.
2. 생성자는 SDK에 기본 앱이 있는지 확인(`getApps()`)한 뒤 `initializeApp` 또는 `getApp`, 그리고 `getAuth`, `getFirestore`를 한 번씩 부른다.
3. 나머지 화면 모듈의 `getInstance()`는 보관된 같은 인스턴스를 받는다. 모든 화면이 같은 `auth`, `db`를 공유한다.

## 5. 핵심 코드와 저장소 내 위치

- 구현: [src/data/firebase.ts](../../src/data/firebase.ts)
- 호출부: [src/App.tsx](../../src/App.tsx), [src/ui/LoginPage.tsx](../../src/ui/LoginPage.tsx), [src/ui/EventListPage.tsx](../../src/ui/EventListPage.tsx), [src/ui/EventDetailPage.tsx](../../src/ui/EventDetailPage.tsx), [src/ui/JoinPage.tsx](../../src/ui/JoinPage.tsx)
- 테스트: [src/data/firebase.test.ts](../../src/data/firebase.test.ts)

```ts
// [Pattern:Singleton] Singleton: Firebase 앱, Auth, Firestore를 한 번만 만들고 모든 호출부가 같은 인스턴스를 쓰게 한다.
export class FirebaseClient implements FirebaseServices {
  // [Pattern:Singleton] 유일한 인스턴스 보관소. getInstance 밖에서는 바꿀 수 없다.
  private static instance: FirebaseClient | null = null

  readonly app: FirebaseApp
  readonly auth: Auth
  readonly db: Firestore

  // [Pattern:Singleton] private 생성자: 외부에서 new FirebaseClient()로 두 번째 인스턴스를 만들 수 없다.
  private constructor() {
    // 모듈이 다시 평가돼(예: 개발 서버 HMR) static 필드가 비어도 SDK에 남은 기본 앱을 재사용한다.
    this.app = getApps().length > 0 ? getApp() : initializeApp({ /* VITE_FIREBASE_* */ })
    this.auth = getAuth(this.app)
    this.db = getFirestore(this.app)
  }

  // [Pattern:Singleton] 유일한 접근 지점. 처음 호출할 때 만들고, 이후에는 같은 인스턴스를 돌려준다.
  static getInstance(): FirebaseClient {
    if (FirebaseClient.instance === null) {
      FirebaseClient.instance = new FirebaseClient()
    }
    return FirebaseClient.instance
  }
}
```

호출부(5곳 모두 같은 형태):

```ts
import { FirebaseClient } from '../data/firebase'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth, db } = FirebaseClient.getInstance()
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 인스턴스 생성 | `firebase.ts` import 시점 부수 효과 | `getInstance()` 첫 호출 시점 |
| 하나만 만든다는 보장 | ES 모듈 캐시에 의존(코드에 규칙 없음) | static 보관소 + private 생성자 + `getApps()` 확인 |
| 접근 지점 | `auth`, `db` 상수 2개 (app은 숨김) | `FirebaseClient.getInstance()` 1개 (app, auth, db 묶음) |
| 모듈 재평가 시 | `initializeApp` 다시 호출 | SDK에 남은 기본 앱을 `getApp()`으로 재사용 |
| 테스트 | SDK 초기화를 끊을 수 없음 | SDK를 mock하고 생성 횟수를 검증 |
| 호출부 코드 | `import { auth, db } from '../data/firebase'` | `const { auth, db } = FirebaseClient.getInstance()` |

호출부는 import 줄과 getInstance 한 줄만 바뀌었다(5개 파일, 각 +4/-1줄). 각 화면의 나머지 코드는 `auth`, `db`라는 같은 이름을 그대로 쓴다. 화면 모듈이 평가될 때 getInstance가 불리므로, 초기화 시점(앱 시작 시 첫 화면 모듈 로드)과 SDK 호출 순서(`initializeApp` → `getAuth` → `getFirestore`)는 변경 전과 같다.

## 7. 검증 결과

2026-12-02, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 62/62 통과 (기존 56 + Singleton 6) |
| Singleton 테스트 | `npx vitest run src/data/firebase.test.ts` | 6/6 통과 |
| lint | `npm run lint` | 오류 0, 경고 3 (기존 `set-state-in-effect` 경고, 이번 변경과 무관) |
| SDK 초기화 위치 | `grep initializeApp\|getAuth(\|getFirestore( src` | `src/data/firebase.ts`에만 있음 |

Singleton 테스트 6건(Firebase SDK를 mock으로 대체):
1. 모듈을 불러오기만 해서는 초기화하지 않는다.
2. getInstance를 3번 호출해도 같은 인스턴스이고 `initializeApp`, `getAuth`, `getFirestore`는 각 1번만 호출된다.
3. auth와 db는 같은 app 인스턴스로 만들어진다.
4. 여러 호출부가 꺼낸 auth와 db는 같은 객체다.
5. SDK에 기본 앱이 이미 있으면 `initializeApp`을 부르지 않고 `getApp()`으로 재사용한다.
6. 생성자가 private이다(`@ts-expect-error`로 타입 검사에서 확인).

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- getInstance가 매번 새로 만들도록 바꾸면 테스트 2건이 실패했다(`AssertionError: ... // Object.is equality`).
- 생성자를 public으로 바꾸면 `tsc -b`가 `error TS2578: Unused '@ts-expect-error' directive`로 실패했다.

**확인하지 않은 것**
- 실제 Firebase 프로젝트에 연결한 브라우저 화면 동작(로그인, 이벤트 목록, 상세, 가입)은 직접 실행해 보지 않았다. 호출부 변경이 import 줄에 한정된다는 점과 빌드, 타입 검사 결과로만 판단했다.
- 개발 서버 HMR에서 모듈이 다시 평가되는 상황은 mock 테스트(5번)로만 확인했다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 인스턴스를 하나만 만든다는 규칙이 코드(private 생성자, static 보관소)로 드러나고 강제된다.
- app, auth, db가 한 객체에 묶여 같은 앱에서 나왔다는 것이 구조로 보인다.
- SDK를 mock해 생성 횟수를 테스트할 수 있게 됐다.

**복잡해진 부분**
- 3줄짜리 모듈 상수가 클래스(인터페이스, static 필드, 생성자, getInstance)로 늘었다.
- 테스트에서 static 상태를 비우려면 `vi.resetModules()`로 모듈을 새로 불러와야 한다.

**한계**
- TypeScript의 `private`는 컴파일 시점 검사다. 런타임에서 `as any` 등으로 우회하면 `new`가 가능하다.
- 전역 상태라서 테스트마다 다른 설정의 인스턴스를 주입하기 어렵다.
- 호출부가 모듈 최상단에서 getInstance를 부르므로, 실제 초기화 시점은 여전히 앱 시작 시점이다(변경 전과 동일하게 유지한 것).
- 화면이 아직 `FirebaseClient`와 `firebase/firestore` 함수를 직접 import한다. CLAUDE.md 규칙("리팩터링 단계 이후 UI에서 직접 import하지 않는다")은 Repository, Facade 리팩터링에서 해결할 일이며 이 PR의 범위가 아니다.
- 환경 변수(`VITE_FIREBASE_*`)가 없을 때의 검사는 변경 전과 마찬가지로 없다.
