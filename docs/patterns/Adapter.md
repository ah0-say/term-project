# Adapter 패턴: Firestore 문서와 도메인 객체 변환 (#22)

SPEC 6절 기준: **적용 위치** 문서와 도메인 객체 변환 / **인정 조건** 도메인 인터페이스를 구현하는 Adapter 클래스 / 담당 A.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 도메인 인터페이스 | `EventInfo`, `MemberInfo`, `RoundInfo`, `ExpenseInfo` (firebase를 import하지 않는 순수 타입) | `src/domain/types.ts` |
| 이를 구현하는 Adapter 클래스 | `EventDocAdapter implements EventInfo` 등 4개 클래스. Firestore 문서 스냅샷을 받아 도메인 인터페이스 모양으로 바꾼다 | `src/data/adapters.ts` |
| 실제 협력 | 화면 3곳이 문서를 Adapter로 감싸 쓰고, 도메인 정산 함수가 Adapter 결과를 그대로 계산한다 | `src/ui/*.tsx`, `src/data/adapters.test.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`9fb5de4`, Singleton 병합 직후)에서 Firestore 문서를 화면용 객체로 바꾸는 코드가 각 컴포넌트의 데이터 로딩 함수 안에 들어 있었다.

`src/ui/EventDetailPage.tsx`

```ts
type EventStatus = 'open' | 'settling' | 'settled'

type EventInfo = {
  name: string
  status: EventStatus
  ownerId: string
  inviteCode: string
}

type Member = {
  uid: string
  displayName: string
  role: 'owner' | 'member'
}
// ...
      const data = eventSnap.data()
      setEvent({
        name: String(data.name ?? ''),
        status: data.status as EventStatus,
        ownerId: String(data.ownerId ?? ''),
        inviteCode: String(data.inviteCode ?? ''),
      })

      const memberSnap = await getDocs(
        query(collection(db, 'events', eid, 'members'), orderBy('joinedAt')),
      )
      setMembers(
        memberSnap.docs.map((m) => ({
          uid: m.id,
          displayName: String(m.data().displayName ?? '이름 없음'),
          role: m.data().role === 'owner' ? 'owner' : 'member',
        })),
      )
```

`src/ui/EventListPage.tsx`

```ts
type EventStatus = 'open' | 'settling' | 'settled'
// ...
          const data = eventSnap.data()
          const item: EventItem = {
            id: eventSnap.id,
            name: String(data.name ?? ''),
            status: data.status as EventStatus,
            isOwner: data.ownerId === user.uid,
            createdAtMs: data.createdAt?.toMillis?.() ?? 0,
          }
```

`src/ui/RoundsSection.tsx`

```ts
type Expense = {
  id: string
  title: string
  amount: number
  payerId: string
  splitType: 'equal' | 'custom'
  shares: Shares
  status: ExpenseStatus
  createdBy: string
}

type Round = {
  id: string
  title: string
  order: number
  participantIds: string[]
  expenses: Expense[]
}
// ...
          const data = r.data()
          const round: Round = {
            id: r.id,
            title: String(data.title ?? ''),
            order: Number(data.order ?? 0),
            participantIds: (data.participantIds ?? []) as string[],
            expenses: expSnap.docs.map((x) => {
              const e = x.data()
              return {
                id: x.id,
                title: String(e.title ?? ''),
                amount: Number(e.amount ?? 0),
                payerId: String(e.payerId ?? ''),
                splitType: e.splitType === 'custom' ? 'custom' : 'equal',
                shares: (e.shares ?? {}) as Shares,
                status: e.status === 'cancelled' ? 'cancelled' : 'active',
                createdBy: String(e.createdBy ?? ''),
              }
            }),
          }
```

### 문제점

1. **변환이 화면 로딩 코드 안에 섞여 있다.** 하나의 `load` 함수가 Firestore 조회, 문서 필드 해석, 기본값 처리, 화면 상태 저장을 모두 한다. 문서 형식이 바뀌면 화면 컴포넌트를 고쳐야 한다.
2. **같은 변환이 중복되고 서로 다르다.** 이벤트 문서 변환이 `EventDetailPage`와 `EventListPage`에 따로 있다. 읽는 필드도 다르다(상세는 inviteCode, 목록은 createdAt).
3. **타입이 화면마다 다시 선언된다.** `EventStatus`가 `src/domain/types.ts`에 있는데도 두 화면이 각자 다시 선언했다. 이벤트, 멤버, 차수, 지출 타입이 모두 화면 지역 타입이었다.
4. **검사 없는 캐스트가 있다.** `data.status as EventStatus`는 알 수 없는 값도 그대로 통과시킨다. `participantIds`와 `shares`도 `as`로 캐스트만 한다.
5. **변환을 따로 테스트할 수 없다.** 변환 코드가 컴포넌트 안에 있어서, 테스트하려면 화면과 Firestore를 함께 띄워야 했다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 화면마다 인라인 변환 | 위 문제 1~5가 남고 SPEC 인정 조건을 만족하지 못한다 |
| 변환 함수(`toEvent(doc)`) | 순수 함수로 분리 | 중복은 줄지만 "도메인 인터페이스를 구현하는 Adapter 클래스"라는 인정 조건과 다르다. `implements`가 없어 도메인 인터페이스와 어긋나도 함수 반환 타입에서만 잡힌다 |
| Firestore `withConverter` | SDK의 FirestoreDataConverter | SDK 타입에 도메인이 묶이고, 조회 코드마다 converter를 붙여야 한다. 이번 범위(읽기 변환)에 비해 영향 범위가 크다 |
| **Adapter 클래스 (선택)** | 문서 스냅샷(Adaptee)을 받아 도메인 인터페이스(Target)를 구현 | `implements`로 도메인 인터페이스를 지키는지 컴파일러가 검사한다. 도메인은 Firestore를 모르고, 변환은 한 곳에서 테스트한다 |

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class EventInfo { <<interface>> id, name, status, ownerId, inviteCode, createdAtMs }
    class MemberInfo { <<interface>> uid, displayName, role }
    class RoundInfo { <<interface>> id, title, order, participantIds }
    class ExpenseInfo { <<interface>> id, title, amount, payerId, splitType, shares, status, createdBy }

    class FirestoreDoc { <<Adaptee>> id, data() }

    class EventDocAdapter { +constructor(doc: FirestoreDoc) }
    class MemberDocAdapter { +constructor(doc: FirestoreDoc) }
    class RoundDocAdapter { +constructor(doc: FirestoreDoc) }
    class ExpenseDocAdapter { +constructor(doc: FirestoreDoc) }

    EventInfo <|.. EventDocAdapter
    MemberInfo <|.. MemberDocAdapter
    RoundInfo <|.. RoundDocAdapter
    ExpenseInfo <|.. ExpenseDocAdapter
    EventDocAdapter ..> FirestoreDoc : 읽어서 변환
    MemberDocAdapter ..> FirestoreDoc
    RoundDocAdapter ..> FirestoreDoc
    ExpenseDocAdapter ..> FirestoreDoc

    EventDetailPage ..> EventDocAdapter : new
    EventDetailPage ..> MemberDocAdapter : new
    EventListPage ..> EventDocAdapter : new
    RoundsSection ..> RoundDocAdapter : new
    RoundsSection ..> ExpenseDocAdapter : new
    settlePairwise ..> ExpenseInfo : SettlementExpense로 사용
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `EventInfo`, `MemberInfo`, `RoundInfo`, `ExpenseInfo` | Target. 화면과 계산이 아는 도메인 모양 | `src/domain/types.ts` | `// [Pattern:Adapter] Target` |
| `FirestoreDoc` (= `DocumentSnapshot`의 `id`, `data()`) | Adaptee. 저장 형식, 필드가 없거나 타입이 다를 수 있다 | `src/data/adapters.ts` | `// [Pattern:Adapter] Adaptee` |
| `EventDocAdapter`, `MemberDocAdapter`, `RoundDocAdapter`, `ExpenseDocAdapter` | Adapter. 문서를 받아 Target을 구현한다. 기본값, 정규화, 거부를 여기서만 한다 | `src/data/adapters.ts` | `// [Pattern:Adapter] Adapter` |
| `EventDetailPage`, `EventListPage`, `RoundsSection` | Client. 문서를 Adapter로 감싸고 이후에는 도메인 인터페이스로만 다룬다 | `src/ui/` | `// [Pattern:Adapter] Client` |

> #25(Repository) 이후: Firestore 조회가 화면에서 저장소 구현체로 옮겨 가면서 Adapter의 Client도 `src/data/firestoreRepositories.ts`가 되었다. 화면은 저장소가 돌려준 도메인 객체만 받는다. 송금용 `TransferDocAdapter`도 이때 추가했다. 자세한 내용은 [Repository.md](Repository.md).

협력 흐름(상세 화면 예):
1. `EventDetailPage.load`가 Firestore에서 `eventSnap`을 읽는다(Adaptee).
2. `new EventDocAdapter(eventSnap)`이 `data()`를 해석해 `EventInfo`를 구현한 객체를 만든다. `status`가 모르는 값이면 `InvalidDocumentError`를 던지고, 화면의 기존 catch가 "이벤트를 불러오지 못했습니다"를 보여 준다.
3. 화면은 `event.name`, `event.status`처럼 `EventInfo`의 필드만 쓴다.

도메인 계산과의 협력: `ExpenseInfo`는 `SettlementExpense`(amount, payerId, shares, status)의 필드를 모두 가진다. 그래서 `ExpenseDocAdapter` 결과를 `settlePairwise` 같은 도메인 함수에 바로 넘길 수 있다(테스트로 확인).

## 5. 핵심 코드와 저장소 내 위치

- Target: [src/domain/types.ts](../../src/domain/types.ts)
- Adaptee, Adapter: [src/data/adapters.ts](../../src/data/adapters.ts)
- Client: [src/ui/EventDetailPage.tsx](../../src/ui/EventDetailPage.tsx), [src/ui/EventListPage.tsx](../../src/ui/EventListPage.tsx), [src/ui/RoundsSection.tsx](../../src/ui/RoundsSection.tsx)
- 테스트: [src/data/adapters.test.ts](../../src/data/adapters.test.ts)

```ts
// src/data/adapters.ts
// [Pattern:Adapter] Adaptee: Firestore 문서 스냅샷. id와 data()만 쓴다(실제 DocumentSnapshot이 이 모양이다).
export type FirestoreDoc = Pick<DocumentSnapshot, 'id' | 'data'>

// [Pattern:Adapter] Adapter: Firestore 이벤트 문서를 EventInfo로 바꾼다.
export class EventDocAdapter implements EventInfo {
  readonly id: string
  readonly name: string
  readonly status: EventStatus
  // ...
  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    if (!EVENT_STATUSES.includes(data.status)) {
      throw new InvalidDocumentError(`알 수 없는 이벤트 상태입니다: ${String(data.status)}`)
    }
    this.id = doc.id
    this.name = String(data.name ?? '')
    this.status = data.status as EventStatus
    // ...
    this.createdAtMs = data.createdAt?.toMillis?.() ?? 0
  }
}
```

```ts
// src/ui/RoundsSection.tsx (Client)
// [Pattern:Adapter] Client: Firestore 문서를 Adapter로 감싸 도메인 인터페이스로만 다룬다.
const round: Round = {
  ...new RoundDocAdapter(r),
  expenses: expSnap.docs.map((x) => new ExpenseDocAdapter(x)),
}
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 변환 위치 | 화면 3곳의 `load` 함수 안 | `src/data/adapters.ts` 한 곳 |
| 이벤트 변환 | 2곳 중복(필드가 서로 다름) | `EventDocAdapter` 1개 |
| 도메인 타입 | 화면마다 지역 타입, `EventStatus` 중복 선언 | `src/domain/types.ts`의 인터페이스 4개 |
| 알 수 없는 이벤트 status | `as EventStatus`로 그대로 통과 | `InvalidDocumentError` → 화면의 기존 오류 문구 |
| participantIds, shares | `as` 캐스트 | 배열·문자열, 숫자 값만 남김 |
| 변환 테스트 | 불가(화면 안에 있음) | 가짜 스냅샷으로 15건 테스트 |
| 화면 코드 | 3개 파일 | +22/-74줄 (`git diff --stat`) |

**화면 동작이 같은 이유**: 각 Adapter의 필드 기본값(`'' `, `'이름 없음'`, `0`, `'equal'`, `'active'`, owner 외 role은 `'member'`)은 변경 전 코드와 같다. 테스트에 변경 전 코드를 그대로 옮긴 비교 함수(`baselineEvent` 등)를 두고, 정상 문서와 필드가 빠진 문서에서 결과가 같은지 확인했다.

**달라진 점**(정상 문서에서는 차이 없음):
- 이벤트 `status`가 `open/settling/settled`가 아니면 예외가 난다. Rules는 이벤트 생성과 갱신에서 이 세 값만 허용하므로 정상 경로로는 생기지 않는다.
- `participantIds`의 문자열이 아닌 값, `shares`의 숫자가 아닌 값은 버린다. 전에는 그대로 화면에 넘어갔다.

## 7. 검증 결과

2026-12-02, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 77/77 통과 (기존 62 + Adapter 15) |
| Adapter 테스트 | `npx vitest run src/data/adapters.test.ts` | 15/15 통과 |
| lint | `npm run lint` | 오류 0, 경고 4. 변경 전과 같은 4건(`set-state-in-effect`, 줄 번호만 이동) |
| 화면의 인라인 변환 | `grep "\.data()" src/ui src/App.tsx` | 0건 |

Adapter 테스트 15건:
- 이벤트(5): EventInfo 변환, 변경 전 코드와 같은 결과(상태 3종 × 문서 3종), createdAt null이면 0, 알 수 없는 status 거부, 없는 문서 거부
- 멤버(3): MemberInfo 변환과 uid=문서 id, owner 외 role은 member, 변경 전 코드와 같은 결과
- 차수(3): RoundInfo 변환, 변경 전 코드와 같은 결과, participantIds 정규화
- 지출(3): ExpenseInfo 변환, 변경 전 코드와 같은 결과, shares의 숫자 아닌 값 제거
- 협력(1): 지출 문서 3개(1개 cancelled)를 Adapter로 바꿔 `settlePairwise`에 넣으면 SPEC 테스트 예시 1 결과(B→A 5000, C→A 10000, C→B 5000)가 나온다

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- `MemberDocAdapter`의 role 판정을 뒤집으면 테스트 2건이 실패했다.
- `EventDocAdapter`에서 `inviteCode` 대입을 지우면 `tsc -b`가 `error TS2564: Property 'inviteCode' has no initializer`로 실패했다. `implements EventInfo`와 readonly 필드 때문에 Target을 빠뜨리면 빌드가 깨진다.

**확인하지 않은 것**
- 실제 Firebase에 연결한 브라우저 화면(이벤트 목록, 상세, 차수와 지출)은 직접 실행해 보지 않았다. 변경 전 코드와의 비교 테스트와 빌드 결과로 판단했다.
- 실제 `DocumentSnapshot`이 아니라 같은 모양(`id`, `data()`)의 대역으로 테스트했다. `Timestamp`는 실제 SDK 클래스를 썼다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 문서 형식을 아는 코드가 `src/data/adapters.ts` 한 곳에 모였다. 화면은 도메인 인터페이스만 안다.
- `implements`로 Adapter가 도메인 인터페이스를 빠짐없이 채우는지 컴파일러가 검사한다.
- 변환을 Firestore 없이 단위 테스트할 수 있다.
- 도메인 계산(`settlePairwise`)이 Adapter 결과를 그대로 받는다.

**복잡해진 부분**
- 인라인 객체 리터럴 대신 클래스 4개와 인터페이스 4개가 생겼다.
- RoundsSection은 Adapter 인스턴스를 펼쳐(`...new RoundDocAdapter(r)`) 지출 목록과 합친다. Adapter 필드가 생성자에서 대입하는 자기 속성이라 펼칠 수 있다. getter로 바꾸면 이 코드가 깨진다.

**한계**
- **읽기 방향만 다룬다.** 도메인 객체를 Firestore 문서로 쓰는 쪽(`EventListPage`의 이벤트 생성 batch, `RoundsSection`의 `addDoc`)은 여전히 화면에서 필드를 직접 만든다. 쓰기 경로는 Repository 리팩터링에서 함께 다룰 일이다.
- 화면이 여전히 Firestore 조회(`getDocs`, `query`)를 직접 한다. CLAUDE.md 규칙("리팩터링 단계 이후 UI에서 직접 import하지 않는다")은 Repository, Facade 리팩터링 범위다.
- `amount`, `order`는 `Number()` 변환만 하고 정수인지 검사하지 않는다(변경 전과 같음). 금액 검사는 Rules(`amount is int`)와 도메인 검사에 맡긴다.
- 정산 UI(`feat/settlement-ui`, #14)는 이 브랜치 기준에 병합되어 있지 않아 그쪽의 송금 문서 변환은 포함하지 않았다.
