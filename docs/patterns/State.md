# State 패턴: 이벤트와 송금 상태 (#29)

SPEC 6절 기준: **적용 위치** 이벤트와 송금 상태 / **인정 조건** 상태별 클래스, 허용되지 않은 전이는 거부 / 담당 A.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 상태별 클래스 | 이벤트 `OpenEventState`, `SettlingEventState`, `SettledEventState`, 송금 `PendingTransferState`, `SentTransferState`, `ConfirmedTransferState`. 각각 `EventState`, `TransferState` 인터페이스를 구현 | `src/domain/states.ts` |
| 허용되지 않은 전이 거부 | 각 상태가 `canTransitionTo(next)`로 한 단계 전이만 허용한다. 허용되지 않은 정산 시작(`startSettlement`)과 송금 확인(`confirmTransfer`)은 그 상태 클래스가 예외로 거부한다 | `src/domain/states.ts` |
| 실제 협력 | `status.ts`(Context)와 화면, 저장소가 status 문자열 대신 상태 객체에 묻는다 | `src/domain/status.ts`, `src/ui/*.tsx`, `src/data/firestoreRepositories.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`2668f04`, Factory 병합 직후)이다. 전이 규칙은 `src/domain/status.ts`의 **다음 상태 표와 `if` 검사**로 되어 있었다. 상태에 따라 달라지는 동작은 **화면과 저장소 곳곳의 status 문자열 비교**로 흩어져 있었다.

`src/domain/status.ts`: 다음 상태 표와 상태별 `if`.

```ts
/** 각 상태에서 갈 수 있는 유일한 다음 상태. null이면 마지막 상태다. */
const NEXT_EVENT_STATUS: Record<EventStatus, EventStatus | null> = {
  open: 'settling',
  settling: 'settled',
  settled: null,
}

const NEXT_TRANSFER_STATUS: Record<TransferStatus, TransferStatus | null> = {
  pending: 'sent',
  sent: 'confirmed',
  confirmed: null,
}

export function canTransitionEvent(from: EventStatus, to: EventStatus): boolean {
  return NEXT_EVENT_STATUS[from] === to
}
// ...
export function startSettlement(status: EventStatus, transferCount: number): EventProgress {
  if (!canTransitionEvent(status, 'settling')) {
    throw new Error('진행 중(open)인 이벤트만 정산을 시작할 수 있습니다.')
  }
  // ... 0건이면 settled, 아니면 settling
}

export function applyTransferConfirmed(event: Readonly<EventProgress>): EventProgress {
  if (event.status !== 'settling') {
    throw new Error('정산 중(settling)인 이벤트에서만 송금을 확인할 수 있습니다.')
  }
  // ... pendingCount - 1, 0이면 settled
}
```

`src/ui/EventDetailPage.tsx`: 한 화면에 status 문자열 비교가 6번 나온다.

```tsx
      {event.status === 'open' && (
        <section>
          <h2>초대 링크</h2>
// ...
      <RoundsSection
        // ...
        editable={event.status === 'open'}
      />

      {isOwner && event.status === 'open' && (
        <StartSettlementSection eid={eid} onStarted={() => void load(true)} />
      )}

      {event.status === 'settled' && (
        <p className="muted" role="status">
          정산이 끝난 이벤트입니다. 완료 보관함에 있으며 읽기만 할 수 있습니다.
        </p>
      )}

      {event.status !== 'open' && auth.currentUser && (
        <TransferSection
          // ...
          readOnly={event.status === 'settled'}
        />
      )}
```

`src/ui/EventListPage.tsx`: 보관함 분류.

```ts
  const activeEvents = events.filter((ev) => ev.status !== 'settled')
  const archivedEvents = events.filter((ev) => ev.status === 'settled')
```

`src/ui/TransferSection.tsx`: 송금 상태에 따른 버튼.

```tsx
              {!readOnly && t.status === 'pending' && (
                <label>
                  <input type="checkbox" /* ... */ onChange={() => void handleSent(t)} />{' '}
                  송금 완료
// ...
              {!readOnly && t.status === 'sent' && (
                <button type="button" /* ... */ onClick={() => void handleConfirmed(t)}>
                  {busyId === t.id ? '저장 중…' : '받았어요'}
```

`src/data/firestoreRepositories.ts`: 송금 확인 가능 여부.

```ts
      if (transferSnap.data()?.status !== 'sent') {
        throw new TransferNotSentError()
      }
```

### 문제점

1. **상태별 동작이 흩어져 있다.** "open이면 수정 가능, settling이면 송금 표시 가능, settled면 읽기 전용"이라는 규칙이 하나의 장소에 없다. EventDetailPage 6곳, EventListPage 2곳, TransferSection 2곳, 저장소 1곳의 문자열 비교에 나뉘어 있다.
2. **같은 의미를 다른 식으로 쓴다.** "송금 목록 표시"는 `!== 'open'`, "읽기 전용"은 `=== 'settled'`로 썼다. 상태가 하나 늘면(예: 정산 취소) 모든 비교가 맞는지 하나씩 다시 봐야 한다.
3. **전이 규칙과 상태별 거부 이유가 따로 있다.** 다음 상태는 표에, "이 상태에서는 정산 시작 불가" 같은 거부는 함수 안의 `if`에 있다. 한 상태의 규칙을 보려면 여러 곳을 봐야 한다.
4. **상태별 클래스가 없다.** SPEC 6절 State 인정 조건을 만족하지 못한다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 다음 상태 표 + 문자열 비교 | 위 문제 1~4가 남고, 상태별 클래스가 없어 SPEC 인정 조건을 만족하지 못한다 |
| 조건 함수 모음(`isEditable(status)` 등) | 문자열 비교를 함수로 감쌈 | 흩어짐은 줄지만 함수마다 `switch(status)`가 반복된다. 상태 하나의 규칙이 함수 여러 개에 나뉜다 |
| 상태 기계 라이브러리(XState 등) | 선언적 상태 기계 | 상태 3개, 전이 2개짜리에 새 의존성은 과하다 |
| 상태를 들고 스스로 바뀌는 Context 클래스(`event.setState(...)`) | 전형적인 GoF 형태 | 이벤트 상태의 원본은 Firestore 문서이고, 바꾸는 일은 batch, 트랜잭션과 Rules가 한다. 화면이 들고 있는 객체가 스스로 상태를 바꾸면 저장 값과 어긋날 수 있다 |
| **상태별 클래스 + status로 상태 객체를 얻는 Context 함수 (선택)** | 상태 클래스가 "할 수 있는 일, 다음 상태, 거부"를 답하고, 호출부는 `eventStateOf(status)`로 얻은 객체에 묻는다 | 한 상태의 규칙이 한 클래스에 모인다. 전이 결과(`EventProgress`)는 값으로 돌려주고 저장은 저장소가 해서, 저장 값과 상태 객체가 어긋나지 않는다 |

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class EventState {
        <<interface>>
        status
        isEditable
        canStartSettlement
        showsTransfers
        acceptsTransferUpdates
        isArchived
        canTransitionTo(next) boolean
        startSettlement(transferCount) EventProgress
        confirmTransfer(pendingCount) EventProgress
    }
    class OpenEventState
    class SettlingEventState
    class SettledEventState
    EventState <|.. OpenEventState
    EventState <|.. SettlingEventState
    EventState <|.. SettledEventState

    class TransferState {
        <<interface>>
        status
        canMarkSent
        canConfirm
        canTransitionTo(next) boolean
    }
    class PendingTransferState
    class SentTransferState
    class ConfirmedTransferState
    TransferState <|.. PendingTransferState
    TransferState <|.. SentTransferState
    TransferState <|.. ConfirmedTransferState

    class status_ts["status.ts (Context)"] {
        canTransitionEvent()
        canTransitionTransfer()
        startSettlement()
        applyTransferConfirmed()
    }
    status_ts ..> EventState : eventStateOf(status)
    status_ts ..> TransferState : transferStateOf(status)

    EventDetailPage ..> EventState : isEditable, canStartSettlement, ...
    EventListPage ..> EventState : isArchived
    TransferSection ..> TransferState : canMarkSent, canConfirm
    FirestoreTransferRepository ..> status_ts : canTransitionTransfer, applyTransferConfirmed
    planSettlement ..> status_ts : startSettlement
```

이벤트 상태 전이(SPEC 4절):

```
open ──startSettlement(n≥1)──▶ settling ──confirmTransfer(1)──▶ settled
  └──────────startSettlement(0)──────────────────────────────▶ settled
settling ──confirmTransfer(n≥2)──▶ settling (pendingCount n-1)
그 밖의 전이(되돌리기, 건너뛰기, 제자리)는 canTransitionTo가 false, startSettlement/confirmTransfer는 예외
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `EventState`, `TransferState` | State 인터페이스 | `src/domain/states.ts` | `// [Pattern: State] State 인터페이스` |
| `OpenEventState`, `SettlingEventState`, `SettledEventState` | ConcreteState(이벤트). 화면 동작 플래그, 다음 상태, 정산 시작과 송금 확인 처리 또는 거부 | `src/domain/states.ts` | `// [Pattern: State] ConcreteState` |
| `PendingTransferState`, `SentTransferState`, `ConfirmedTransferState` | ConcreteState(송금). 송금 완료, 받았어요 가능 여부와 다음 상태 | `src/domain/states.ts` | `// [Pattern: State] ConcreteState` |
| `eventStateOf`, `transferStateOf` | status 값으로 상태 객체를 얻는다. 모르는 값은 `UnknownStateError` | `src/domain/states.ts` | - |
| `canTransitionEvent`, `canTransitionTransfer`, `startSettlement`, `applyTransferConfirmed` | Context. 이름과 인자는 그대로이고, 판단을 현재 상태 객체에 맡긴다 | `src/domain/status.ts` | `// [Pattern: State] Context` |
| `EventDetailPage`, `EventListPage`, `TransferSection`, `FirestoreTransferRepository` | Client. status 문자열을 비교하지 않고 상태 객체에 묻는다 | `src/ui/`, `src/data/` | `// [Pattern: State] Client` |

상태 객체는 내부 값이 없어서 상태마다 하나씩만 만들어 함께 쓴다(`EVENT_STATES`, `TRANSFER_STATES`).

협력 흐름(송금 확인 → 완료):
1. TransferSection이 `transferStateOf(t.status).canConfirm`이 참인 송금에만 "받았어요" 버튼을 보인다(sent 상태).
2. 저장소의 `confirm` 트랜잭션이 `canTransitionTransfer(현재 status, 'confirmed')`로 다시 확인한다. 거짓이면 `TransferNotSentError`.
3. `applyTransferConfirmed({status, pendingCount})` → `eventStateOf('settling').confirmTransfer(n)`이 다음 `EventProgress`를 계산한다. 1이면 settled가 된다.
4. 화면이 이벤트를 다시 읽으면 `eventStateOf('settled')`가 `isArchived: true`, `acceptsTransferUpdates: false`를 답한다. 버튼이 사라지고 읽기 전용 안내가 나온다.

## 5. 핵심 코드와 저장소 내 위치

- 상태 클래스: [src/domain/states.ts](../../src/domain/states.ts)
- Context: [src/domain/status.ts](../../src/domain/status.ts)
- Client: [src/ui/EventDetailPage.tsx](../../src/ui/EventDetailPage.tsx), [src/ui/EventListPage.tsx](../../src/ui/EventListPage.tsx), [src/ui/TransferSection.tsx](../../src/ui/TransferSection.tsx), [src/data/firestoreRepositories.ts](../../src/data/firestoreRepositories.ts)
- 테스트: [src/domain/states.test.ts](../../src/domain/states.test.ts), 기존 [src/domain/status.test.ts](../../src/domain/status.test.ts)

```ts
// src/domain/states.ts
// [Pattern: State] ConcreteState: settling. 차수와 지출은 잠기고, 송금 확인을 받는다.
export class SettlingEventState implements EventState {
  readonly status = 'settling'
  readonly isEditable = false
  readonly canStartSettlement = false
  readonly showsTransfers = true
  readonly acceptsTransferUpdates = true
  readonly isArchived = false

  canTransitionTo(next: EventStatus): boolean {
    return next === 'settled'
  }

  startSettlement(): EventProgress {
    throw new Error('진행 중(open)인 이벤트만 정산을 시작할 수 있습니다.')
  }

  confirmTransfer(pendingCount: number): EventProgress {
    if (!Number.isSafeInteger(pendingCount) || pendingCount < 1) {
      throw new Error('확인할 송금이 남아 있지 않습니다.')
    }
    const next = pendingCount - 1
    return { status: next === 0 ? 'settled' : 'settling', pendingCount: next }
  }
}
```

```ts
// src/domain/status.ts (Context)
export function applyTransferConfirmed(event: Readonly<EventProgress>): EventProgress {
  return eventStateOf(event.status).confirmTransfer(event.pendingCount)
}
```

```tsx
// src/ui/EventDetailPage.tsx (Client)
// [Pattern: State] Client: status 문자열을 비교하지 않고, 현재 상태 객체에 무엇을 보여 줄지 묻는다.
const state = eventStateOf(event.status)
// ...
{state.isEditable && <section>{/* 초대 링크 */}</section>}
<RoundsSection /* ... */ editable={state.isEditable} />
{isOwner && state.canStartSettlement && <StartSettlementSection /* ... */ />}
{state.isArchived && <p>{/* 읽기 전용 안내 */}</p>}
{state.showsTransfers && auth.currentUser && (
  <TransferSection /* ... */ readOnly={!state.acceptsTransferUpdates} />
)}
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 전이 규칙 | `NEXT_EVENT_STATUS`, `NEXT_TRANSFER_STATUS` 표 | 각 상태 클래스의 `canTransitionTo` |
| 거부 | 함수 안 `if (status !== ...)` | 그 상태 클래스의 `startSettlement`, `confirmTransfer`가 예외 |
| 화면의 status 비교 | EventDetailPage 6, EventListPage 2, TransferSection 2 | 0 (상태 객체 속성 사용) |
| 저장소의 sent 비교 | `status !== 'sent'` | `canTransitionTransfer(status, 'confirmed')` |
| 상태 하나의 규칙 | 표, `if`, 화면 여러 곳에 분산 | 클래스 하나 |
| `status.ts` 공개 함수 | 4개 | 같은 이름과 인자의 4개 (Context) |
| 코드 양 | - | 호출부 5개 파일 +40/-45줄. 새 파일 `states.ts` |

**화면 동작이 같은 이유**
- 상태 객체의 속성값은 변경 전 화면 조건을 그대로 옮긴 것이다.
  - `isEditable`, `canStartSettlement` = `status === 'open'`
  - `showsTransfers` = `status !== 'open'`
  - `isArchived`, `!acceptsTransferUpdates`(송금 목록이 보일 때) = `status === 'settled'`
  - `canMarkSent` = `'pending'`, `canConfirm` = `'sent'`
- 테스트에 변경 전 조건과 다음 상태 표를 그대로 옮겨 두고, 모든 상태와 모든 (현재, 다음) 쌍에서 같은 결과인지 확인했다.
- 오류 문구도 같다.
- 기존 `status.test.ts`(16건)는 고치지 않고 그대로 통과한다.

**달라진 점**: 모르는 status로 `startSettlement`나 `applyTransferConfirmed`를 부르면 전에는 "진행 중(open)인 이벤트만…"/"정산 중(settling)인 이벤트에서만…" 문구였다. 지금은 `UnknownStateError`("알 수 없는 이벤트 상태입니다: …")다. 저장된 이벤트 문서의 status는 `EventDocAdapter`와 Rules가 세 값으로 제한하므로 정상 경로에서는 생기지 않는다. `canTransitionEvent`/`canTransitionTransfer`는 모르는 값에 전과 같이 false를 돌려준다.

## 7. 검증 결과

2026-12-04, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 124/124 통과 (기존 113 + State 11), 기존 테스트 수정 없음 |
| State 테스트 | `npx vitest run src/domain/states.test.ts` | 11/11 통과 |
| lint | `npm run lint` | 오류 0, 경고 5 (변경 전과 같은 `set-state-in-effect` 5건) |
| 다음 상태 표 | `grep "NEXT_EVENT_STATUS\|NEXT_TRANSFER_STATUS" src` | 0건 |

State 테스트 11건:
- 클래스(2): status마다 해당 상태 클래스, 모르는 status(`'toString'` 같은 객체 속성 이름 포함)는 `UnknownStateError`
- 화면 동작(2): 이벤트 상태 플래그, 송금 상태 플래그가 변경 전 화면 조건과 같음
- 전이 거부(4): 이벤트 9쌍, 송금 9쌍이 변경 전 표와 같음, 모르는 status의 전이는 false, 허용되지 않은 정산 시작과 송금 확인을 기존 문구로 거부
- 협력(3):
  - Context가 상태 객체 메서드를 부름(spy로 확인)
  - open → settling(2) → settling(1) → settled로 가며 상태 객체와 화면 동작이 바뀌고, 마지막 상태에서는 더 갈 곳이 없음
  - 0건이면 바로 `SettledEventState`

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- settled에서 open으로 가는 전이를 허용하면 State 테스트 1건, 전체 3건 실패(기존 `status.test.ts`도 잡음)
- settling에서 `isEditable = true`로 바꾸면 2건 실패
- sent에서 `canMarkSent = true`로 바꾸면 1건 실패

**확인하지 않은 것**
- 실제 브라우저에서 open, settling, settled 이벤트의 상세 화면과 보관함, 송금 버튼을 직접 확인하지 않았다. 변경 전 조건과의 비교 테스트와 빌드로 판단했다.
- 저장소 변경은 sent 비교 한 줄이다. 이 경로의 에뮬레이터 테스트(`tests/rules/repositories.test.ts`)는 로컬에 Java가 없어 실행하지 못했다. 메모리 대역 단위 테스트(`src/data/firestoreRepositories.test.ts`)는 그대로 통과했다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 상태 하나의 규칙(할 수 있는 일, 다음 상태, 거부 이유)을 클래스 하나에서 볼 수 있다.
- 화면에서 status 문자열 비교가 사라졌다. "송금 목록 표시"(`!== 'open'`)와 "읽기 전용"(`=== 'settled'`)처럼 의미가 다른 조건에 각각 이름이 생겼다.
- 상태를 추가하면 인터페이스의 모든 속성과 메서드를 채워야 해서, 빠진 규칙을 컴파일러가 잡는다.
- `status.ts`의 공개 함수 이름과 인자가 그대로라 기존 호출부(`planSettlement`, 저장소)와 기존 테스트를 고치지 않았다.

**복잡해진 부분**
- 표 두 개와 함수 네 개였던 코드가 인터페이스 2개, 클래스 6개, 조회 함수 2개로 늘었다.
- 거부 메서드(`SettledEventState.startSettlement` 등)는 예외만 던지는 짧은 코드가 상태마다 반복된다.
- `canTransitionEvent`는 모르는 값에서 예전처럼 false를 돌려주려고 `UnknownStateError`를 잡는다.

**한계**
- 상태 객체는 판단만 하고 상태를 바꾸지 않는다. 실제 상태 변경은 저장소의 batch와 트랜잭션, Firestore Rules가 한다. Rules(`firestore.rules`)에도 같은 전이 규칙이 따로 있어 두 곳을 함께 맞춰야 한다.
- 저장소가 쓸 필드를 고를 때의 비교(`plan.status === 'settled'`이면 `settledAt` 기록)는 그대로 두었다. 화면 동작이 아니라, 계산된 결과로 저장할 필드를 정하는 코드라서다.
- 상태 문구(`STATUS_LABEL`, `TRANSFER_STATUS_LABEL`)는 화면에 남겼다. 도메인에 화면 문구를 넣지 않으려는 선택이며, 이벤트 문구는 두 화면에 중복되어 있다.
- 지출의 active/cancelled는 SPEC 6절 State 범위(이벤트와 송금)가 아니라 바꾸지 않았다.
