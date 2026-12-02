# Repository 패턴: Firestore 접근 (#25)

SPEC 6절 기준: **적용 위치** Firestore 접근 / **인정 조건** 인터페이스와 Firestore 구현체 분리 / 담당 A.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 인터페이스 | `EventRepository`, `MemberRepository`, `RoundRepository`, `TransferRepository`. firebase를 import하지 않는 순수 타입 | `src/domain/repositories.ts` |
| Firestore 구현체 | `FirestoreEventRepository` 등 4개 클래스가 각 인터페이스를 `implements` | `src/data/firestoreRepositories.ts` |
| 분리 | 화면은 인터페이스 타입의 인스턴스만 받는다. 구현체를 만드는 곳은 `src/data/repositories.ts` 한 곳이다. 화면 코드에 `firebase/firestore` import가 0건이다 | `src/data/repositories.ts`, `src/ui/*.tsx` |

## 1. 해결하려던 문제

### 변경 전

baseline(`7512fe9`, Adapter와 정산 화면 병합 직후)에서는 화면 컴포넌트 6개가 `firebase/firestore`를 직접 import했다. 각 컴포넌트가 문서 경로, 쿼리, batch, 트랜잭션을 직접 만들었다. 아래는 핵심 부분을 그대로 옮긴 것이다.

`src/ui/RoundsSection.tsx`: 조회, 추가, 취소를 모두 화면이 한다.

```ts
import {
  addDoc,
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
// ...
// 베이스라인: 화면, 입력 검사, Firestore 요청을 이 컴포넌트에 모아 둔다.
// ...
      const roundSnap = await getDocs(
        query(collection(db, 'events', eid, 'rounds'), orderBy('order')),
      )
      const list = await Promise.all(
        roundSnap.docs.map(async (r) => {
          const expSnap = await getDocs(
            query(collection(db, 'events', eid, 'rounds', r.id, 'expenses'), orderBy('createdAt')),
          )
          // [Pattern:Adapter] Client: Firestore 문서를 Adapter로 감싸 도메인 인터페이스로만 다룬다.
          const round: Round = {
            ...new RoundDocAdapter(r),
            expenses: expSnap.docs.map((x) => new ExpenseDocAdapter(x)),
          }
          return round
        }),
      )
// ...
      await addDoc(collection(db, 'events', eid, 'rounds'), {
        title,
        order: nextOrder,
        participantIds,
        createdBy: myUid,
        createdAt: serverTimestamp(),
      })
// ...
      await addDoc(collection(db, 'events', eid, 'rounds', round.id, 'expenses'), {
        title,
        amount,
        payerId: expPayer,
        splitType: expSplitType,
        shares,
        status: 'active',
        createdBy: myUid,
        createdAt: serverTimestamp(),
      })
// ...
      await updateDoc(doc(db, 'events', eid, 'rounds', roundId, 'expenses', expenseId), {
        status: 'cancelled',
      })
```

`src/ui/EventListPage.tsx`: 컬렉션 그룹 조회와 이벤트 생성 batch.

```ts
      // 내가 멤버인 이벤트: members 컬렉션 그룹에서 uid가 나인 문서를 찾고, 상위 이벤트를 읽는다.
      const memberSnap = await getDocs(
        query(collectionGroup(db, 'members'), where('uid', '==', user.uid)),
      )
      const items = await Promise.all(
        memberSnap.docs.map(async (memberDoc) => {
          const eventRef = memberDoc.ref.parent.parent
          if (!eventRef) return null
          const eventSnap = await getDoc(eventRef)
          if (!eventSnap.exists()) return null
          // ...
// ...
      // 이벤트 문서와 방장 멤버 문서를 한 batch로 만든다 (Rules가 같은 batch를 요구).
      const eventRef = doc(collection(db, 'events'))
      const inviteCode = makeInviteCode()
      const batch = writeBatch(db)
      batch.set(eventRef, {
        name: trimmed,
        ownerId: user.uid,
        inviteCode,
        status: 'open',
        pendingCount: 0,
        settlementMode: 'pairwise',
        lastConfirmedTransferId: null,
        createdAt: serverTimestamp(),
        settledAt: null,
      })
      batch.set(doc(eventRef, 'members', user.uid), { /* uid, displayName, role: 'owner', inviteCode, joinedAt */ })
      await batch.commit()
```

`src/ui/TransferSection.tsx`: 송금 확인 트랜잭션.

```ts
      const eventRef = doc(db, 'events', eid)
      const transferRef = doc(eventRef, 'transfers', t.id)
      await runTransaction(db, async (tx) => {
        const [eventSnap, transferSnap] = await Promise.all([tx.get(eventRef), tx.get(transferRef)])
        if (transferSnap.data()?.status !== 'sent') {
          throw new Error('NOT_SENT')
        }
        // increment 대신 읽은 값에서 1을 뺀 값을 직접 쓴다.
        const next = applyTransferConfirmed({ /* ... */ })
        tx.update(transferRef, { status: 'confirmed', confirmedAt: serverTimestamp() })
        tx.update(eventRef, /* pendingCount, lastConfirmedTransferId, (0이면) status settled, settledAt */)
      })
```

같은 방식으로 `EventDetailPage`(이벤트, 멤버 조회), `JoinPage`(멤버 확인, 가입), `StartSettlementSection`(차수와 지출 조회, 정산 시작 batch)도 Firestore를 직접 호출했다.

### 문제점

1. **저장 방식이 화면에 퍼져 있다.** 문서 경로(`events/{eid}/rounds/{rid}/expenses`), 필드 이름, `serverTimestamp()`, batch와 트랜잭션 구성이 6개 화면 파일에 흩어져 있다. 저장 형식을 바꾸려면 화면을 모두 고쳐야 한다.
2. **같은 조회가 중복된다.** 차수와 지출 읽기가 `RoundsSection`(정렬 있음)과 `StartSettlementSection`(정렬 없음)에 따로 있었다.
3. **화면이 Firestore 없이 동작할 수 없다.** 조회와 저장이 컴포넌트 안에 있어서, 정산 시작이나 송금 확인 같은 저장 흐름을 화면과 Firestore 없이 테스트할 수 없었다.
4. **CLAUDE.md 규칙과 어긋난다.** "Firebase 접근은 src/data에만 둔다. 리팩터링 단계 이후 UI에서 직접 import하지 않는다."
5. **도메인 오류가 문자열로 구분된다.** 송금 확인 실패를 `new Error('NOT_SENT')`의 메시지 문자열로 구분했다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 화면이 Firestore 직접 호출 | 위 문제 1~5가 남고 SPEC 인정 조건을 만족하지 못한다 |
| 함수 모음 모듈(`firestoreApi.ts`) | 경로와 쿼리를 함수로 분리 | 중복은 줄지만 인터페이스가 없어 "인터페이스와 구현체 분리"가 아니다. 테스트에서 다른 구현으로 바꿔 끼울 경계가 없다 |
| 범용 `Repository<T>` (get/list/add/update) | 컬렉션마다 같은 CRUD | 정산 시작 batch, 송금 확인 트랜잭션, 컬렉션 그룹 조회처럼 이 앱의 핵심 저장 동작이 CRUD에 맞지 않는다. 결국 화면이 조합해야 한다 |
| Facade 먼저 | 서비스 창구 하나로 묶음 | SPEC에서 Facade는 별도 패턴(공통 담당)이다. Facade가 기댈 저장 경계가 먼저 있어야 한다 |
| **도메인별 Repository 인터페이스 + Firestore 구현체 (선택)** | 이벤트, 멤버, 차수와 지출, 송금 4개 저장소. 메서드는 화면이 실제로 하는 저장 동작 단위 | 인터페이스는 domain, 구현체는 data에 둔다. 화면은 인터페이스만 보고, batch와 트랜잭션 같은 원자성은 구현체 안에 숨는다 |

인터페이스를 `src/domain`에 둔 이유: 화면과 앞으로 만들 Facade(`src/services`)가 Firestore 구현체가 아니라 인터페이스에 의존하게 하려는 것이다. `src/domain`은 firebase를 import하지 않는다는 CLAUDE.md 규칙도 지킨다.

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class EventRepository {
        <<interface>>
        findById(eid)
        findByMember(uid)
        createWithOwner(input)
        startSettlement(eid, plan)
    }
    class MemberRepository {
        <<interface>>
        listByEvent(eid)
        isMember(eid, uid)
        join(eid, input)
    }
    class RoundRepository {
        <<interface>>
        listWithExpenses(eid)
        addRound(eid, input)
        addExpense(eid, rid, input)
        cancelExpense(eid, rid, xid)
    }
    class TransferRepository {
        <<interface>>
        listByEvent(eid)
        markSent(eid, tid)
        confirm(eid, tid)
    }
    class FirestoreEventRepository
    class FirestoreMemberRepository
    class FirestoreRoundRepository
    class FirestoreTransferRepository
    class repositories_ts["src/data/repositories.ts (조립 지점)"]
    class FirebaseClient["FirebaseClient (Singleton)"]
    class Adapters["EventDocAdapter 등 (Adapter)"]

    EventRepository <|.. FirestoreEventRepository
    MemberRepository <|.. FirestoreMemberRepository
    RoundRepository <|.. FirestoreRoundRepository
    TransferRepository <|.. FirestoreTransferRepository
    repositories_ts ..> FirebaseClient : getInstance().db
    repositories_ts ..> FirestoreEventRepository : new(db)
    FirestoreEventRepository ..> Adapters : 문서 → 도메인 객체

    EventListPage ..> EventRepository
    EventDetailPage ..> EventRepository
    EventDetailPage ..> MemberRepository
    JoinPage ..> MemberRepository
    RoundsSection ..> RoundRepository
    StartSettlementSection ..> RoundRepository
    StartSettlementSection ..> EventRepository
    TransferSection ..> TransferRepository
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `EventRepository`, `MemberRepository`, `RoundRepository`, `TransferRepository` | Repository 인터페이스. 화면이 필요한 저장 동작을 도메인 타입으로 정의 | `src/domain/repositories.ts` | `// [Pattern: Repository] Repository 인터페이스` |
| `FirestoreEventRepository` 등 4개 | Firestore 구현체. 경로, 쿼리, batch, 트랜잭션을 안다. 읽은 문서는 Adapter로 바꿔 돌려준다 | `src/data/firestoreRepositories.ts` | `// [Pattern: Repository] Firestore 구현체` |
| `eventRepository` 등 4개 인스턴스 | 조립 지점. Singleton의 `db`로 구현체를 만들어 인터페이스 타입으로 내보낸다 | `src/data/repositories.ts` | `// [Pattern: Repository] 조립 지점` |
| `EventDetailPage`, `EventListPage`, `JoinPage`, `RoundsSection`, `StartSettlementSection`, `TransferSection` | Client. 인터페이스 메서드만 호출한다 | `src/ui/` | `// [Pattern: Repository] Client` |
| `TransferNotSentError` | 저장소가 던지는 도메인 오류. 화면은 `instanceof`로 구분한다 | `src/domain/repositories.ts` | - |

다른 패턴과의 협력:
- **Singleton**: 구현체는 생성자로 `Firestore`를 받는다. 앱에서는 `FirebaseClient.getInstance().db`를, 테스트에서는 대역이나 에뮬레이터 클라이언트를 넣는다.
- **Adapter**: 구현체가 Adapter의 Client가 되었다. 화면은 문서 스냅샷을 보지 않는다.
- **도메인 계산**: `startSettlement(eid, plan)`는 도메인 함수 `planSettlement`의 결과를 그대로 저장한다. `confirm`은 도메인 함수 `applyTransferConfirmed`로 다음 상태를 계산한다.

협력 흐름(정산 시작):
1. `StartSettlementSection`이 `roundRepository.listWithExpenses(eid)`로 지출을 읽는다(`ExpenseInfo[]`).
2. 화면이 지출을 검사하고, 도메인 `planSettlement(expenses, mode)`로 송금 계획을 만든다.
3. `eventRepository.startSettlement(eid, plan)`이 events 갱신과 transfers 생성을 writeBatch 한 번으로 저장한다. 0건이면 settled로 바로 끝낸다.
4. Rules가 거절하면 Firebase 오류가 그대로 올라오고, 화면은 기존처럼 `permission-denied` 코드로 문구를 고른다.

## 5. 핵심 코드와 저장소 내 위치

- 인터페이스: [src/domain/repositories.ts](../../src/domain/repositories.ts)
- Firestore 구현체: [src/data/firestoreRepositories.ts](../../src/data/firestoreRepositories.ts)
- 조립 지점: [src/data/repositories.ts](../../src/data/repositories.ts)
- 송금 Adapter 추가: [src/data/adapters.ts](../../src/data/adapters.ts) (`TransferDocAdapter`)
- Client: `src/ui/` 6개 파일
- 테스트: [src/data/firestoreRepositories.test.ts](../../src/data/firestoreRepositories.test.ts), [tests/rules/repositories.test.ts](../../tests/rules/repositories.test.ts)

```ts
// src/domain/repositories.ts
// [Pattern: Repository] Repository 인터페이스: 송금 저장소
export interface TransferRepository {
  listByEvent(eid: string): Promise<TransferInfo[]>
  markSent(eid: string, tid: string): Promise<void>
  confirm(eid: string, tid: string): Promise<void>
}
```

```ts
// src/data/firestoreRepositories.ts
// [Pattern: Repository] Firestore 구현체: 송금 저장소
export class FirestoreTransferRepository implements TransferRepository {
  private readonly db: Firestore
  constructor(db: Firestore) { this.db = db }
  // ...
  async confirm(eid: string, tid: string): Promise<void> {
    const eventRef = doc(this.db, 'events', eid)
    const transferRef = doc(eventRef, 'transfers', tid)
    await runTransaction(this.db, async (tx) => {
      const [eventSnap, transferSnap] = await Promise.all([tx.get(eventRef), tx.get(transferRef)])
      if (transferSnap.data()?.status !== 'sent') {
        throw new TransferNotSentError()
      }
      const next = applyTransferConfirmed({ /* 읽은 status, pendingCount */ })
      tx.update(transferRef, { status: 'confirmed', confirmedAt: serverTimestamp() })
      tx.update(eventRef, /* pendingCount, lastConfirmedTransferId, (0이면) settled, settledAt */)
    })
  }
}
```

```ts
// src/data/repositories.ts
// [Pattern: Repository] 조립 지점: Firestore 구현체를 만들어 인터페이스 타입으로 내보낸다.
const { db } = FirebaseClient.getInstance()
export const transferRepository: TransferRepository = new FirestoreTransferRepository(db)
```

```ts
// src/ui/TransferSection.tsx (Client)
await transferRepository.confirm(eid, t.id)
// ...
if (err instanceof TransferNotSentError) { /* 기존과 같은 안내 문구 */ }
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 화면의 `firebase/firestore` import | 6개 파일 | 0개 |
| 문서 경로, 쿼리, batch, 트랜잭션 | 6개 화면 파일에 분산 | `src/data/firestoreRepositories.ts` 한 곳 |
| 차수와 지출 읽기 | `RoundsSection`, `StartSettlementSection`에 중복 | `RoundRepository.listWithExpenses` 하나 |
| 화면이 아는 것 | Firestore API, 경로, 필드 | 인터페이스 메서드와 도메인 타입 |
| 송금 확인 실패 구분 | `err.message === 'NOT_SENT'` | `err instanceof TransferNotSentError` |
| 송금 문서 변환 | 화면에서 인라인 변환(`status as TransferStatus`) | `TransferDocAdapter` (모르는 status는 거부) |
| 저장 흐름 테스트 | 불가 | 메모리 대역 13건 + 에뮬레이터 8건 |
| 화면 코드 양 | - | 6개 파일 +71/-244줄 |

**화면 동작이 같은 이유**: 구현체의 각 메서드는 화면에 있던 호출을 그대로 옮긴 것이다. 문서 경로, 필드 값, `orderBy`, batch와 트랜잭션 구성, 송금 정렬 방식이 같다. 오류는 감싸지 않고 그대로 던지므로, 화면의 `permission-denied` 분기와 안내 문구도 바뀌지 않았다.

**달라진 점**(정상 데이터에서는 차이 없음):
- 정산 시작 때 지출 읽기가 `RoundsSection`과 같은 정렬 조회(`orderBy('order')`, `orderBy('createdAt')`)를 쓴다. Firestore는 정렬 필드가 없는 문서를 결과에서 빼지만, Rules가 차수의 `order`와 지출의 `createdAt`(서버 시간)을 필수로 요구하므로 정상 데이터에서는 같은 문서 집합이다.
- 정산 시작의 지출 검사가 원본 문서가 아니라 Adapter 결과(`ExpenseInfo`)를 받는다.
  - 상태 값이 이상한 지출: 전에는 "지출 상태가 올바르지 않은" 오류였다. 지금은 Adapter가 active로 정리한 뒤 금액 검사를 한다.
  - shares에 숫자가 아닌 값: 전에는 "금액 형식" 오류였다. 지금은 Adapter가 그 값을 버린 뒤 "분담 합계가 총액과 다른" 오류가 난다.
  - 두 경우 모두 정산은 막힌다.
- 송금 문서의 status가 `pending/sent/confirmed`가 아니면 목록 읽기가 실패해 "송금 내역을 불러오지 못했습니다"가 나온다. 전에는 그대로 표시했다. Rules가 이 세 값만 허용한다.

## 7. 검증 결과

2026-12-02, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 (`tests/rules/repositories.test.ts` 타입 검사 포함) |
| 전체 단위 테스트 | `npm test` | 90/90 통과 (기존 77 + Repository 13) |
| lint | `npm run lint` | 오류 0, 경고 5. 변경 전과 같은 5건(`set-state-in-effect`) |
| 화면의 Firestore import | `git grep -c "firebase/firestore" -- src/ui` | 변경 전 6개 파일 → 변경 후 0 |
| 에뮬레이터 + Rules | `npm run test:rules` | **로컬 미실행**(Java 없음). CI `rules-emulator` job에서 실행 예정 |

Repository 단위 테스트 13건(`src/data/firestoreRepositories.test.ts`). `firebase/firestore`를 메모리 대역으로 바꾸고, 실제 구현체 클래스를 인터페이스 타입으로 받아 실행한다.
- EventRepository(5): 이벤트와 방장 문서 생성, findById(없으면 null), findByMember 필터, 정산 시작 batch(SPEC 예시 1, 3건), 0건이면 settled 직행
- MemberRepository(2): 가입과 가입 순서 목록, isMember
- RoundRepository(2): 차수 order 순·지출 생성 순 정렬과 active 생성, cancelExpense는 삭제 없이 cancelled
- TransferRepository(3): markSent, sent가 아니면 `TransferNotSentError`이고 아무것도 바뀌지 않음, confirm이 pendingCount를 줄이고 마지막에 settled
- 협력(1): 생성 → 가입 → 차수와 지출 3개 → 정산 시작 → 송금 3건 sent와 confirm → settled (SPEC 예시 2의 B→A 15000, C→A 10000, C→B 5000)

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- `confirm`의 sent 검사를 지우면 1건 실패
- `findByMember`의 `where('uid', '==', uid)`를 지우면 2건 실패
- 0건 정산의 status를 settling으로 바꾸면 1건 실패

에뮬레이터 테스트 8건(`tests/rules/repositories.test.ts`). 같은 구현체를 역할별 클라이언트로 만들어 실제 에뮬레이터와 `firestore.rules` 위에서 실행한다. 이벤트 생성, 내 이벤트 목록, 잘못된 초대 코드 거절, 차수와 지출 추가와 취소, 멤버의 정산 시작 거절, 0건 직행, 정산 시작부터 sent와 confirm까지의 완료, 다른 사람 송금 confirm 거절을 다룬다. **이 PC에는 Java가 없어 실행하지 못했다.** 결과는 CI에서 확인해야 한다.

**확인하지 않은 것**
- 실제 Firebase에 연결한 브라우저 화면 동작(로그인, 목록, 생성, 가입, 차수와 지출, 정산 시작, 송금 확인)은 직접 실행해 보지 않았다.
- 메모리 대역은 Firestore의 경로, 필터, 정렬, batch, 트랜잭션을 흉내 낸 것이다. 실제 SDK 동작과 Rules 통과 여부는 위 에뮬레이터 테스트가 CI에서 돌아야 확인된다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 화면에서 Firestore가 사라졌다. 화면은 "무엇을 저장하는가"만 말하고, "어떻게 저장하는가"(경로, batch, 트랜잭션)는 구현체가 맡는다.
- 정산 시작 batch와 송금 확인 트랜잭션처럼 원자성이 필요한 동작이 메서드 하나로 묶였다. 화면이 일부만 쓰는 실수를 할 수 없다.
- 구현체가 `Firestore`를 생성자로 받으므로 메모리 대역, 에뮬레이터 클라이언트로 바꿔 끼워 테스트할 수 있다.
- 차수와 지출 조회 중복이 없어졌다.

**복잡해진 부분**
- 파일 3개(인터페이스, 구현체, 조립 지점)와 입력 타입(`NewEvent` 등)이 생겼다. 화면에서 메서드 이름만 보고는 어떤 문서가 바뀌는지 알 수 없어 구현체를 찾아가야 한다.
- `tsconfig.node.json`의 모듈 해석을 `nodenext`에서 `bundler`로 바꿨다. 에뮬레이터 테스트가 `src` 코드(확장자 없는 import)를 불러오기 위해서다.
- 단위 테스트의 Firestore 대역(약 100줄)을 유지해야 한다.

**한계**
- 인증(`firebase/auth`)은 이번 범위가 아니다. `EventListPage`의 `signOut`, `LoginPage`의 로그인과 가입, 각 화면의 `auth.currentUser`는 여전히 화면에서 Firebase를 쓴다.
- 지출 검사(정수, 합계)는 여전히 `StartSettlementSection` 화면에 있다. 검사와 계산, 저장을 묶는 일은 Facade 리팩터링 범위다.
- 정산 시작 전에 지출을 읽고 batch를 쓰기까지 사이에 지출이 바뀌는 경우는 이전과 마찬가지로 막지 못한다.
- `writeBatch` 500건 제한에 대한 검사(`MAX_TRANSFERS`)는 화면에 남아 있다.
