# Observer 패턴: 화면 실시간 갱신 (#35)

SPEC 6절 기준: **적용 위치** 화면 실시간 갱신 / **인정 조건** 직접 만든 Store의 subscribe와 notify, onSnapshot은 그 안에서 연결 / 담당 공통.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 직접 만든 Store | `SnapshotStore<T>`(라이브러리 없이 작성). 구독자 목록, `subscribe`, `notify`, `getSnapshot` | `src/store/store.ts` |
| subscribe와 notify | 화면이 `useStore(store)`로 구독하고, Store가 값이 올 때마다 모든 구독자에게 `notify`한다 | `src/store/store.ts`, `src/store/useStore.ts` |
| onSnapshot은 그 안에서 연결 | Store는 첫 구독자가 생길 때 원본(저장소의 `watchById`, `watchByEvent`)에 연결하고, 이 메서드 안에서만 `onSnapshot`을 부른다. 화면 코드에는 `onSnapshot`이 없다 | `src/data/firestoreRepositories.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`fa0e697`, Composite 병합 직후)에는 **실시간 갱신이 없었다.** 저장소 어디에도 `onSnapshot`이 없고(`git grep onSnapshot` 0건), 화면은 한 번 읽은 뒤 **자기 행동 뒤에만 직접 다시 읽었다.** 그래서 다시 읽는 콜백이 컴포넌트 사이에 얽혀 있었다.

`src/ui/EventDetailPage.tsx`: 이벤트와 멤버를 한 번 읽는 `load`, 그리고 자식에게 "다시 읽어 달라"는 콜백을 넘긴다.

```tsx
  // silent면 로딩 화면 없이 다시 읽는다(화면 상태를 유지한 채 갱신할 때).
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽는다. Firestore 경로와 쿼리는 모른다.
      const found = await eventRepository.findById(eid)
      if (!found) {
        setError('이벤트를 찾을 수 없습니다.')
        return
      }
      setEvent(found)
      setMembers(await memberRepository.listByEvent(eid))
    } catch (err) {
      // ... permission-denied면 접근 권한 문구, 아니면 불러오기 실패 문구
    } finally {
      if (!silent) setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void load()
  }, [load])
// ...
        <StartSettlementSection eid={eid} onStarted={() => void load(true)} />
// ...
        <TransferSection
          // ...
          onEventChanged={() => void load(true)}
```

`src/ui/TransferSection.tsx`: 송금 목록을 한 번 읽고, 송금 완료·받았어요 뒤에 직접 다시 읽은 다음 부모에게도 알린다.

```tsx
  const loadTransfers = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      setTransfers(await transferRepository.listByEvent(eid))
    } catch (err) { /* ... */ } finally {
      setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void loadTransfers()
  }, [loadTransfers])
// ...
      await transferRepository.markSent(eid, t.id)
      await loadTransfers()
// ...
      await transferRepository.confirm(eid, t.id)
      await loadTransfers()
      onEventChanged()
```

`src/ui/StartSettlementSection.tsx`: 정산 시작 뒤 부모에게 다시 읽으라고 알린다.

```tsx
      await eventRepository.startSettlement(eid, plan)
      setConfirming(false)
      onStarted()
```

### 문제점

1. **다른 사람의 변경이 보이지 않는다.** 정산 중에는 여러 멤버가 각자 송금 완료와 받았어요를 누른다. B가 "송금 완료"를 눌러도 A의 화면에는 "받았어요" 버튼이 새로고침 전까지 나타나지 않는다. 마지막 확인으로 이벤트가 완료되어도 다른 멤버 화면은 계속 "정산 중"이다.
2. **갱신 책임이 콜백 사슬로 흩어져 있다.** 자식이 저장한 뒤 `onStarted`, `onEventChanged`로 부모의 `load(true)`를 부르고, 자기 목록도 `loadTransfers()`로 다시 읽는다. 새 화면이 같은 데이터를 쓰면 이 사슬에 또 연결해야 한다. 하나라도 빠지면 그 화면은 오래된 값을 보여 준다.
3. **같은 데이터를 화면마다 따로 읽는다.** 이벤트 문서는 상세 화면의 `load`가, 송금 목록은 TransferSection이 각자 읽고 각자 상태를 들고 있다.
4. **SPEC 인정 조건(직접 만든 Store, onSnapshot 연결)을 만족하는 구조가 없다.**

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 콜백으로 다시 읽기 | 위 문제 1~4가 남는다 |
| 화면에서 직접 `onSnapshot` | 컴포넌트 `useEffect` 안에서 구독 | 실시간은 되지만, Firestore가 다시 화면에 들어온다(Repository #25 규칙 위반). 구독자 목록, 연결·해제 관리가 화면마다 반복되고 SPEC 조건("Store 안에서 연결")과 다르다 |
| 일정 간격으로 다시 읽기(polling) | `setInterval`로 `listByEvent` | 지연이 생기고 읽기 비용이 계속 든다. Observer가 아니다 |
| 상태 관리 라이브러리(Redux, Zustand 등) | 라이브러리 Store | 새 의존성이고, SPEC은 "직접 만든 Store"를 요구한다 |
| **직접 만든 Store + 저장소 watch 안의 onSnapshot (선택)** | `SnapshotStore`가 구독자를 관리하고, 원본은 저장소 인터페이스의 `watch` 메서드 | 화면은 Store만 구독한다. `onSnapshot`은 Firestore 구현체 안에만 있어 Repository 경계를 지킨다. React 쪽은 내장 `useSyncExternalStore`로 연결해 새 의존성이 없다 |

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class Subscribable~T~ {
        <<interface>>
        subscribe(listener) unsubscribe
        getSnapshot() T
    }
    class SnapshotStore~T~ {
        -state: StoreState
        -listeners: Set~Listener~
        -disconnect
        subscribe(listener)
        getSnapshot()
        retry()
        -notify(next)
    }
    class Listener~T~ {
        <<Observer>>
        (state) void
    }
    Subscribable <|.. SnapshotStore
    SnapshotStore o--> "0..*" Listener : notify
    SnapshotStore ..> Watch : connect(첫 구독 때)

    class Watch["Watch (저장소 watch 메서드)"]
    class FirestoreEventRepository { watchById(eid) }
    class FirestoreTransferRepository { watchByEvent(eid) }
    FirestoreEventRepository ..> onSnapshot
    FirestoreTransferRepository ..> onSnapshot

    class useStore["useStore(store)"]
    useStore ..> Subscribable : useSyncExternalStore
    EventDetailPage ..> useStore : 이벤트 Store
    TransferSection ..> useStore : 송금 Store
```

흐름(B가 송금 완료를 누를 때, A의 화면):

```
B 화면 ── transferRepository.markSent ──▶ Firestore
                                            │ (변경)
A 화면의 송금 Store ◀── onSnapshot 콜백 ◀──┘   (watchByEvent 안)
   └─ notify ──▶ useStore 구독자(TransferSection) ──▶ React가 다시 그림 → "받았어요" 버튼 표시
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `Listener<T>` | Observer. Store가 새 상태를 넘겨 부르는 함수 | `src/store/store.ts` | `// [Pattern:Observer] Observer` |
| `Subscribable<T>` | Subject 인터페이스(`subscribe`, `getSnapshot`) | `src/store/store.ts` | `// [Pattern:Observer] Subject 인터페이스` |
| `SnapshotStore<T>` | ConcreteSubject. 구독자 목록 관리, 원본 연결·해제, `notify`, `retry` | `src/store/store.ts` | `// [Pattern:Observer] ConcreteSubject` |
| `useStore` | 컴포넌트를 구독자로 등록(React `useSyncExternalStore`) | `src/store/useStore.ts` | `// [Pattern:Observer] Observer 연결` |
| `watchById`, `watchByEvent` | Store의 원본. 이 안에서만 `onSnapshot`을 부르고, 문서를 Adapter로 바꿔 넘긴다 | `src/data/firestoreRepositories.ts` (인터페이스는 `src/domain/repositories.ts`) | `// [Pattern:Observer] onSnapshot 연결` |
| `EventDetailPage`, `TransferSection` | 구독하는 화면(Observer 쪽) | `src/ui/` | `// [Pattern:Observer] Observer` |

Store의 수명:
1. 화면이 `useMemo`로 이벤트마다 Store를 하나 만든다.
2. `useStore`가 `subscribe`하면, 첫 구독자일 때 Store가 `watch`를 불러 `onSnapshot`을 연다. 상태는 loading이다.
3. 스냅샷이 올 때마다 Store가 `{ status: 'ready', data }`로 바꾸고 모든 구독자에게 알린다. 실패하면 `{ status: 'error' }`다.
4. 화면이 사라져 마지막 구독자가 떠나면 Store가 `onSnapshot` 구독을 끊고 loading으로 돌아간다.

## 5. 핵심 코드와 저장소 내 위치

- Subject, ConcreteSubject: [src/store/store.ts](../../src/store/store.ts)
- 화면 연결: [src/store/useStore.ts](../../src/store/useStore.ts)
- onSnapshot 연결: [src/data/firestoreRepositories.ts](../../src/data/firestoreRepositories.ts), 인터페이스 [src/domain/repositories.ts](../../src/domain/repositories.ts)
- 구독 화면: [src/ui/EventDetailPage.tsx](../../src/ui/EventDetailPage.tsx), [src/ui/TransferSection.tsx](../../src/ui/TransferSection.tsx)
- 테스트: [src/store/store.test.ts](../../src/store/store.test.ts), [src/data/firestoreRepositories.test.ts](../../src/data/firestoreRepositories.test.ts) 마지막 describe

```ts
// src/store/store.ts
// [Pattern:Observer] ConcreteSubject: 구독자 목록을 들고, 원본에서 값이 오면 모든 구독자에게 알린다.
export class SnapshotStore<T> implements Subscribable<StoreState<T>> {
  private state: StoreState<T> = { status: 'loading' }
  private readonly listeners = new Set<Listener<StoreState<T>>>()
  // ...
  subscribe = (listener) => {
    this.listeners.add(listener)
    if (this.disconnect === null) this.open()     // 첫 구독자: 원본(onSnapshot) 연결
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.disconnect !== null) {
        this.disconnect()                          // 마지막 구독자: 연결 해제
        this.disconnect = null
        this.state = { status: 'loading' }
      }
    }
  }

  private notify(next: StoreState<T>): void {
    this.state = next
    for (const listener of [...this.listeners]) listener(next)
  }
}
```

```ts
// src/data/firestoreRepositories.ts
// [Pattern:Observer] onSnapshot 연결: Store가 이 함수로 Firestore 실시간 구독을 연다.
watchByEvent(eid: string): Watch<TransferInfo[]> {
  return (next, fail) =>
    onSnapshot(
      collection(this.db, 'events', eid, 'transfers'),
      (snap) => deliver(fail, () => next(toSortedTransfers(snap.docs))),
      fail,
    )
}
```

```tsx
// src/ui/TransferSection.tsx
// [Pattern:Observer] Observer: 송금 Store를 구독한다. 다른 멤버가 송금 완료나 받았어요를 표시하면 Store가 알려 다시 그린다.
const transferStore = useMemo(() => new SnapshotStore(transferRepository.watchByEvent(eid)), [eid])
const transferState = useStore(transferStore)
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 다른 멤버의 변경 | 새로고침해야 보임 | Store가 알려 바로 보임(이벤트 status, 송금 상태) |
| 내 행동 뒤 갱신 | `load(true)`, `loadTransfers()`를 직접 호출 | 호출 없음. 저장하면 onSnapshot → Store → 화면 |
| 다시 읽기 콜백 | `onStarted`, `onEventChanged` props | 없음(두 props 삭제) |
| `onSnapshot` 위치 | 없음 | 저장소 Firestore 구현체 2곳(`watchById`, `watchByEvent`) |
| 화면의 Firestore import | 0 | 0 (그대로) |
| 송금 목록 "다시 시도" | `loadTransfers()` | `transferStore.retry()` |
| 화면 코드 | - | 3개 파일 +72/-68줄 |
| lint 경고 | 5건 | 4건 (TransferSection의 `set-state-in-effect`가 `loadTransfers`와 함께 사라짐) |

**화면에서 같은 것**: 보여 주는 내용, 문구, 로딩·빈 목록·권한 거절·불러오기 실패 메시지, 버튼 조건은 바꾸지 않았다. 이벤트를 찾을 수 없을 때, 권한이 없을 때의 문구도 같다.

**화면에서 달라진 것**
- 다른 멤버가 바꾼 이벤트 status와 송금 상태가 **새로고침 없이 반영된다.** 이 패턴의 목적이며, 변경 전에는 없던 동작이다.
- 송금 완료·받았어요를 누른 뒤 목록이 잠깐 "불러오는 중"으로 바뀌지 않는다. 다시 읽지 않고 Store가 새 값을 알리기 때문이다.
- 멤버 목록은 실시간이 아니다. 정산 중에는 바뀌지 않아 변경 전처럼 한 번 읽는다.

## 7. 검증 결과

2026-12-04, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 147/147 통과 (기존 134 + Store 9 + 구독 흐름 4), 기존 테스트의 기대값 수정 없음 |
| Store와 구독 흐름 테스트 | `npx vitest run src/store src/data/firestoreRepositories.test.ts` | 26/26 통과 |
| lint | `npm run lint` | 오류 0, 경고 4 (변경 전 5건 중 4건, 모두 기존 `set-state-in-effect`) |
| 다시 읽기 콜백 | `grep "load(true)\|loadTransfers\|onStarted\|onEventChanged" src` | 0건 |

Store 테스트 9건(`src/store/store.test.ts`, 원본은 대역):
- 구독 전에는 loading이고 연결하지 않음
- 첫 구독 때 한 번만 연결하고 모든 구독자에게 알림
- 바뀌기 전까지 같은 스냅샷 객체(`useSyncExternalStore` 조건)
- 실패 알림
- 구독 해제한 구독자는 알림을 받지 않고, 마지막 구독자가 떠나면 연결 해제
- 재구독하면 새로 연결
- retry(loading → ready, 구독자 유지)
- 구독자 없을 때 retry는 무시
- 알림 중 구독 해제에도 다른 구독자는 알림을 받음

구독 흐름 테스트 4건(`src/data/firestoreRepositories.test.ts` 마지막 describe). 실제 저장소 구현체와 Store를 잇고, `firebase/firestore`의 `onSnapshot`은 메모리 대역으로 실행했다.
- 다른 화면에서 `markSent`하면 송금 Store 구독자가 다시 읽지 않고 새 목록(`B→A:sent`)을 받음
- 송금을 모두 확인하면 이벤트 Store 구독자가 `settled`를 받음
- 없는 이벤트는 `null`, 잘못된 문서(모르는 status)는 실패로 알림
- 구독자가 모두 떠나면 onSnapshot 구독도 0개

이 테스트를 위해 기존 메모리 대역에 `onSnapshot`을 추가했다. 쓰기(단일, batch, 트랜잭션)가 끝날 때마다 새 스냅샷을 보낸다. 기존 테스트의 기대값은 바꾸지 않았다.

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- Store가 첫 구독자에게만 알리게 바꾸면 2건 실패
- 마지막 구독자가 떠나도 연결을 유지하게 바꾸면 3건 실패
- 잘못된 문서를 실패로 알리지 않게(`deliver`의 try/catch 제거) 바꾸면 1건 실패

**확인하지 않은 것**
- **실제 Firestore와 브라우저 두 개로 실시간 갱신을 직접 확인하지 않았다.** 예: B가 송금 완료를 누르면 A의 화면에 "받았어요"가 바로 나타나는지. 메모리 대역 테스트와 빌드로만 확인했다.
- 실제 `onSnapshot`은 첫 스냅샷을 비동기로 보내고, 내 쓰기는 서버 반영 전에 로컬 값으로 먼저 알린다(지연 보상). 대역은 동기로 보낸다. 이 차이로 실제 화면에서 순서나 횟수가 테스트와 다를 수 있다.
- 에뮬레이터에서 `onSnapshot`과 Rules(멤버만 읽기)의 조합은 실행하지 않았다(로컬에 Java 없음).

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 다른 멤버의 송금 표시와 정산 완료가 새로고침 없이 보인다.
- 다시 읽기 콜백 사슬(`onStarted`, `onEventChanged`, 행동 뒤 `loadTransfers`)이 사라졌다. 저장하는 쪽은 저장만 하고, 보여 주는 쪽은 구독만 한다.
- `onSnapshot`이 저장소 구현체 안에만 있어 화면은 여전히 Firestore를 모른다(Repository 경계 유지).
- Store를 원본 없이 단위 테스트할 수 있다.

**복잡해진 부분**
- 파일 2개(`store.ts`, `useStore.ts`)와 저장소 메서드 2개가 늘었다.
- 화면이 Store 상태(loading, ready, error)를 해석하는 코드가 생겼다. 상세 화면은 이벤트 Store 상태와 멤버 로딩 상태를 합쳐 로딩과 오류를 정한다.
- 구독을 여는 동안 Firestore 읽기 비용이 계속 생긴다(문서가 바뀔 때마다 읽기).

**한계**
- 실시간은 이벤트 문서와 송금 목록만이다. 멤버 목록, 차수와 지출(`RoundsSection`), 이벤트 목록(`EventListPage`)은 변경 전처럼 한 번 읽는다. 차수와 지출은 정산 시작 전 여러 멤버가 동시에 추가할 수 있어, 필요하면 같은 Store로 확장할 수 있다.
- Store는 화면(`useMemo`)마다 만들어져 화면 사이에서 공유하지 않는다. 같은 이벤트를 보는 두 컴포넌트가 생기면 구독이 두 개가 된다.
- 오프라인, 지연 보상(로컬 쓰기 먼저 표시) 상태를 화면에 따로 표시하지 않는다.
