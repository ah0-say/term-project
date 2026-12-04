# Command 패턴: 지출 추가·취소(undo 지원)와 송금 확인(undo 미지원) (#33)

SPEC 6절 기준: **적용 위치** 지출 추가와 취소(undo 지원), 송금 확인(undo 미지원) / **인정 조건** execute와 undo, 이력 스택 / 담당 B.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| execute | 모든 Command가 `execute()`를 가진다. 화면은 Command를 만들어 Invoker(`CommandHistory.run`)에 넘기고, Invoker가 `execute()`를 부른다 | `src/domain/commands.ts` |
| undo | `UndoableCommand.undo()`. 지출 추가의 undo는 만든 지출을 cancelled로, 지출 취소의 undo는 active로 되돌린다. 송금 확인 Command는 undo가 없다 | `src/domain/commands.ts` |
| 이력 스택 | `CommandHistory`가 undo가 있는 Command만 배열 스택에 쌓고, `undo()`는 마지막 것부터 되돌린다 | `src/domain/commands.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`origin/ah0say` `3ecec83`)에서는 지출 추가, 지출 취소, 송금 확인을 각 화면 컴포넌트의 이벤트 핸들러가 저장소를 직접 불러 처리했다. **되돌리기(undo)는 아예 없었다.** 지출을 잘못 취소하면 같은 지출을 처음부터 다시 입력해야 했고, 취소한 지출을 active로 돌리는 저장소 메서드도 없었다. SPEC 4절은 "이벤트가 open인 동안 undo로 cancelled에서 active로 복구"를 요구하고, 8절은 이 undo를 Command 리팩터링 PR에서 구현한다고 적고 있다.

`src/ui/RoundsSection.tsx` (변경 전) — 지출 추가 저장 부분:

```tsx
    setSavingExpense(true)
    setExpError(null)
    try {
      await roundRepository.addExpense(eid, round.id, {
        title,
        amount,
        payerId: expPayer,
        splitType,
        shares,
        createdBy: myUid,
      })
      setOpenRoundId(null)
      await load()
    } catch (err) {
      console.error(err)
      setExpError(
        errorCode(err) === 'permission-denied'
          ? '지출을 추가할 수 없습니다. 이미 정산이 시작되었거나 권한이 없습니다.'
          : '지출을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setSavingExpense(false)
    }
  }
```

`src/ui/RoundsSection.tsx` (변경 전) — 지출 취소:

```tsx
  async function handleCancelExpense(roundId: string, expenseId: string) {
    setActionError(null)
    try {
      await roundRepository.cancelExpense(eid, roundId, expenseId)
      await load()
    } catch (err) {
      console.error(err)
      setActionError(
        errorCode(err) === 'permission-denied'
          ? '지출을 취소할 수 없습니다. 작성자나 방장만, 정산 시작 전에만 취소할 수 있습니다.'
          : '지출을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    }
  }
```

`src/ui/TransferSection.tsx` (변경 전) — 송금 확인:

```tsx
  // 받는 사람: sent → confirmed (SPEC 4절). pendingCount 감소와 완료 전환은 저장소가 한 트랜잭션으로 처리한다.
  async function handleConfirmed(t: Transfer) {
    if (busyId) return
    setBusyId(t.id)
    setActionError(null)
    try {
      await transferRepository.confirm(eid, t.id)
    } catch (err) {
      console.error(err)
      if (err instanceof TransferNotSentError) {
        setActionError('아직 보낸 사람이 송금 완료를 표시하지 않았습니다. 화면을 새로고침해 주세요.')
      } else if (errorCode(err) === 'permission-denied') {
        setActionError('받았음을 표시할 수 없습니다. 이미 처리됐거나 권한이 없습니다. 화면을 새로고침해 주세요.')
      } else {
        setActionError('받았음을 저장하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setBusyId(null)
    }
  }
```

`src/domain/repositories.ts` (변경 전) — 지출 저장소 인터페이스:

```ts
  /** 지출은 status active로 만든다. */
  addExpense(eid: string, rid: string, input: NewExpense): Promise<void>
  cancelExpense(eid: string, rid: string, xid: string): Promise<void>
```

### 문제점

- **되돌릴 정보가 남지 않았다.** 핸들러는 저장소를 부르고 끝나서, "방금 무엇을 했는지"(어떤 지출을 만들었는지, 어떤 지출을 취소했는지)가 어디에도 남지 않았다. `addExpense`는 새 지출 id도 돌려주지 않아, 추가를 되돌리려 해도 대상을 알 수 없었다.
- **undo를 핸들러에 붙이면 화면마다 따로 구현해야 한다.** 지출 추가와 취소는 되돌리는 방법이 서로 다르고(추가 → cancelled, 취소 → active), 송금 확인은 되돌리면 안 된다(SPEC 4절 "송금 상태는 되돌리지 않는다"). 이 차이를 핸들러마다 if로 다루면, "마지막 동작"을 기억하는 상태와 분기가 컴포넌트 안에 흩어진다.
- 참고: baseline의 "한 컴포넌트에 몰려 있다"는 설명은 일부만 맞다. 지출 추가·취소는 `RoundsSection` 한 곳에, 송금 확인은 `TransferSection`에 있었다. 저장은 이미 저장소(Repository 패턴)가 맡고 있었다. 이번 문제의 핵심은 "몰려 있음"보다 "동작이 객체가 아니라서 기록하고 되돌릴 수 없음"이다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 택하지 않은 이유 |
|---|---|---|
| 핸들러에 "마지막 동작" 상태 추가 | `lastAction = { type: 'add', xid }` 같은 상태를 두고 undo 버튼이 type으로 분기 | 동작 종류가 늘 때마다 undo 분기가 화면에 늘어난다. 여러 번 되돌리려면 결국 스택을 직접 관리해야 한다 |
| 저장소에 undo 메서드 추가 | `RoundRepository.undoLast()` | 저장소는 Firestore 접근만 맡는다(Repository 패턴). "사용자가 마지막에 한 일"은 화면 세션의 정보라 저장소가 알 수 없다 |
| Memento(스냅샷 저장 후 복원) | 지출 문서 전체를 저장해 두고 되돌릴 때 덮어쓰기 | Rules가 createdBy, createdAt 변경을 막고, 다른 멤버가 그사이 바꾼 내용까지 덮어쓴다. 여기서 필요한 되돌리기는 status 한 필드뿐이다 |
| **Command (선택)** | 동작마다 execute와 undo를 가진 객체, Invoker가 이력 스택 관리 | 되돌리는 방법을 동작 객체가 알고, 화면은 `history.undo()`만 부른다. 되돌릴 수 없는 송금 확인은 undo를 구현하지 않는 것으로 타입에서 구분된다 |

## 3. 구조도

```mermaid
classDiagram
    class Command {
        <<interface>>
        +label: string
        +execute() Promise~void~
    }
    class UndoableCommand {
        <<interface>>
        +undo() Promise~void~
    }
    class CommandHistory {
        -stack: UndoableCommand[]
        +run(command) Promise~void~
        +undo() Promise~void~
        +nextUndoLabel: string | null
    }
    class AddExpenseCommand {
        -xid: string | null
        +execute()  addExpense → xid 저장
        +undo()     cancelExpense(xid)
    }
    class CancelExpenseCommand {
        +execute()  cancelExpense
        +undo()     restoreExpense
    }
    class ConfirmTransferCommand {
        +execute()  confirm
    }
    class RoundRepository {
        <<interface>>
        +addExpense() Promise~string~
        +cancelExpense()
        +restoreExpense()
    }
    class TransferRepository {
        <<interface>>
        +confirm()
    }

    Command <|-- UndoableCommand
    UndoableCommand <|.. AddExpenseCommand
    UndoableCommand <|.. CancelExpenseCommand
    Command <|.. ConfirmTransferCommand
    CommandHistory o-- UndoableCommand : 이력 스택
    AddExpenseCommand --> RoundRepository : Receiver
    CancelExpenseCommand --> RoundRepository : Receiver
    ConfirmTransferCommand --> TransferRepository : Receiver
    RoundsSection ..> CommandHistory : run, undo
    TransferSection ..> CommandHistory : run
    EventDetailPage ..> CommandHistory : 이벤트마다 1개 생성
```

동작 순서(지출 취소 후 되돌리기):

```
RoundsSection ─ new CancelExpenseCommand(repo, eid, rid, xid, title)
      │
      └─ history.run(cmd) ─▶ cmd.execute() ─▶ repo.cancelExpense()   (Firestore status: cancelled)
                            └ undo가 있으므로 stack.push(cmd)
[되돌리기: 지출 취소 '점심'] 클릭
      └─ history.undo() ─▶ stack 맨 위 cmd.undo() ─▶ repo.restoreExpense() (status: active)
                          └ 성공하면 stack.pop()

TransferSection ─ history.run(new ConfirmTransferCommand(...)) ─▶ execute() ─▶ repo.confirm()
                  └ undo가 없으므로 스택에 쌓지 않음
```

## 4. 참여 요소의 역할과 관계

| 역할 | 클래스/코드 | 하는 일 |
|---|---|---|
| Command | `Command` 인터페이스 | `label`과 `execute()`. 모든 동작의 공통 모양 |
| Command (되돌리기 가능) | `UndoableCommand` 인터페이스 | `undo()`를 더한다. Invoker는 이 인터페이스를 구현한 것만 쌓는다(`isUndoable`) |
| ConcreteCommand | `AddExpenseCommand` | execute: `addExpense`가 돌려준 새 지출 id를 기억한다. undo: 그 id를 `cancelExpense`(hard delete 없음) |
| ConcreteCommand | `CancelExpenseCommand` | execute: `cancelExpense`. undo: `restoreExpense`(cancelled → active) |
| ConcreteCommand (undo 없음) | `ConfirmTransferCommand` | execute: `confirm`(트랜잭션). undo를 구현하지 않는다 |
| Invoker | `CommandHistory` | `run`: execute 후 되돌릴 수 있으면 스택에 push. `undo`: 맨 위 Command의 undo가 성공하면 pop. 실패하면 스택을 그대로 둔다 |
| Receiver | `RoundRepository`, `TransferRepository` | 실제 저장을 한다. Command는 인터페이스만 알고 Firestore를 모른다 |
| Client | `EventDetailPage`, `RoundsSection`, `TransferSection` | EventDetailPage는 이벤트마다 이력을 하나 만들어 두 화면에 넘기고, 두 화면은 Command를 만들어 `history.run`에 넘긴다. RoundsSection은 되돌리기 버튼에서 `history.undo()`를 부른다 |

## 5. 핵심 코드와 저장소 내 위치

| 파일 | 내용 |
|---|---|
| [src/domain/commands.ts](../../src/domain/commands.ts) | `Command`, `UndoableCommand`, `isUndoable`, `CommandHistory`, `AddExpenseCommand`, `CancelExpenseCommand`, `ConfirmTransferCommand` |
| [src/domain/repositories.ts](../../src/domain/repositories.ts) | `RoundRepository.addExpense`가 새 id를 돌려주도록 변경, `restoreExpense` 추가 |
| [src/data/firestoreRepositories.ts](../../src/data/firestoreRepositories.ts) | `addExpense`가 `ref.id` 반환, `restoreExpense`는 `updateDoc(..., { status: 'active' })` |
| [src/ui/EventDetailPage.tsx](../../src/ui/EventDetailPage.tsx) | 이벤트 Store와 함께 `CommandHistory`를 `useMemo([eid])`로 만들어 두 화면에 `history`로 넘김 |
| [src/ui/RoundsSection.tsx](../../src/ui/RoundsSection.tsx) | 지출 추가·취소를 Command로 실행, `handleUndo`, "되돌리기: …" 버튼 |
| [src/ui/TransferSection.tsx](../../src/ui/TransferSection.tsx) | 받았어요 → `history.run(new ConfirmTransferCommand(...))` |

Invoker (`src/domain/commands.ts`):

```ts
// [Pattern: Command] Invoker: Command를 실행하고, 되돌릴 수 있는 것만 이력 스택에 쌓는다.
// 실행이나 되돌리기가 실패하면 스택을 바꾸지 않아 같은 동작을 다시 시도할 수 있다.
export class CommandHistory {
  private readonly stack: UndoableCommand[] = []

  async run(command: Command): Promise<void> {
    await command.execute()
    if (isUndoable(command)) this.stack.push(command)
  }

  async undo(): Promise<void> {
    const last = this.stack.at(-1)
    if (!last) return
    await last.undo()
    this.stack.pop()
  }

  get nextUndoLabel(): string | null {
    return this.stack.at(-1)?.label ?? null
  }
}
```

ConcreteCommand 예 (`src/domain/commands.ts`):

```ts
export class AddExpenseCommand implements UndoableCommand {
  // ...
  async execute(): Promise<void> {
    this.xid = await this.rounds.addExpense(this.eid, this.rid, this.input)
  }

  async undo(): Promise<void> {
    if (this.xid === null) throw new Error('실행하지 않은 지출 추가는 되돌릴 수 없습니다.')
    await this.rounds.cancelExpense(this.eid, this.rid, this.xid)
  }
}

export class ConfirmTransferCommand implements Command {
  readonly label = '송금 확인'
  // ...
  execute(): Promise<void> {
    return this.transfers.confirm(this.eid, this.tid)
  }
}
```

Client (`src/ui/RoundsSection.tsx`, 변경 후):

```tsx
      // [Pattern: Command] Client: 지출 취소 Command를 만들어 Invoker에 맡긴다.
      await history.run(new CancelExpenseCommand(roundRepository, eid, roundId, expense.id, expense.title))
      setUndoLabel(history.nextUndoLabel)
      await load()
```

```tsx
      // [Pattern: Command] Client: 무엇을 되돌릴지는 Invoker의 이력 스택이 안다.
      await history.undo()
      setUndoLabel(history.nextUndoLabel)
      await load()
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 지출 추가·취소 실행 | 핸들러가 `roundRepository.addExpense`/`cancelExpense` 직접 호출 | 핸들러가 Command를 만들어 `history.run` |
| 송금 확인 실행 | `transferRepository.confirm` 직접 호출 | `history.run(new ConfirmTransferCommand(...))`. 이력에는 쌓이지 않음 |
| 되돌리기 | 없음 | 지출 추가·취소를 마지막 것부터 여러 번 되돌릴 수 있음(이벤트가 open이고 같은 화면에 머무는 동안) |
| `addExpense` 반환값 | `Promise<void>` | `Promise<string>`(새 지출 id) |
| `restoreExpense` | 없음 | cancelled → active |
| 화면 | 되돌리기 버튼 없음 | open 이벤트에서 이력이 있으면 "되돌리기: 지출 추가 '점심'" 같은 버튼 표시 |
| 오류 문구 | — | 기존 문구는 그대로. 되돌리기 실패 문구 2개 추가 |
| lint 경고 | 4건 | 4건(같은 경고, 줄 번호만 이동) |

**기존 동작에서 달라진 점(의도한 추가):** 되돌리기 버튼과 그 오류 문구가 새로 생겼다. SPEC 4절과 8절이 이 PR에서 undo를 구현하라고 정해 둔 기능이다. 지출 추가·취소·송금 확인의 결과, 문구, 버튼 조건은 바꾸지 않았다.

## 7. 검증 결과

실행 환경: Windows 11, Node(로컬), `npm run build`, `npm test`(Vitest 5.1.0), `npm run lint`(oxlint).

| 확인 | 결과 |
|---|---|
| `npm run build` | 성공 |
| `npm test` | 13개 파일, **158/158 통과**(기존 147 + 새로 11). 기존 테스트 기대값은 바꾸지 않았다 |
| `npm run lint` | 오류 0, 경고 4건(baseline과 같은 경고) |

새 Vitest (11건):

- `src/domain/commands.test.ts` (9건, 메모리 Receiver 대역)
  - 지출 추가의 undo는 execute가 받은 id를 cancelled로 바꾼다(지우지 않음)
  - 실행하지 않은 지출 추가의 undo는 오류를 던지고 저장소를 부르지 않는다
  - 지출 취소의 undo는 active로 복구한다
  - 지출 추가·취소는 undo가 있고 송금 확인은 없다(`isUndoable`)
  - Invoker는 마지막 것부터 되돌린다: 추가(점심) → 추가(커피) → 취소(점심) 후 undo 3번이 restore x1 → cancel x2 → cancel x1 순서로 불린다
  - 송금 확인은 실행되지만 이력에 쌓이지 않고, undo는 그 앞의 지출 추가를 되돌린다(송금 확인은 그대로)
  - 송금 확인만 실행했으면 되돌릴 것이 없다
  - execute가 실패하면 이력에 쌓지 않는다
  - undo가 실패하면 이력에 남고, 다시 시도하면 성공한다
- `src/data/firestoreRepositories.test.ts` (2건, 실제 저장소 구현체 + firebase/firestore 메모리 대역)
  - `addExpense`가 새 지출 id를 돌려주고 `restoreExpense`가 cancelled를 active로 복구한다
  - 실제 `FirestoreRoundRepository`를 Receiver로 써서 추가 → 취소 → undo → undo 했을 때 문서가 지워지지 않고 `cancelled → active → cancelled`로 바뀐다

일부러 망가뜨려 확인(mutation, 확인 후 `git checkout`으로 되돌림):

| 망가뜨린 것 | 실패한 테스트 수 |
|---|---|
| undo가 스택 맨 아래(가장 오래된 것)를 되돌림 | 2 |
| execute 전에 스택에 push | 1 |
| undo 전에 스택에서 pop | 1 |
| undo가 없는 Command(송금 확인)도 스택에 push | 2 |

Rules 테스트 2건을 `tests/rules/repositories.test.ts`에 추가했다: `[멤버] RoundRepository.restoreExpense(이벤트 open) → 허용`, `[멤버] 정산 시작 뒤 RoundRepository.restoreExpense → 거절`. **로컬에 Java가 없어 실행하지 못했다.** 타입 검사(`npm run build`)만 통과했고, 실제 결과는 CI의 rules-emulator job에서 확인해야 한다.

확인하지 않은 것:

- 실제 브라우저에서 되돌리기 버튼을 눌러 보지 않았다.
- 실제 Firestore/에뮬레이터에서 `restoreExpense`가 Rules를 통과하는지(위 Rules 테스트, CI 대기).

## 8. 장점, 복잡해진 부분, 한계

장점
- 되돌리는 방법을 각 Command가 알고, 화면은 `history.undo()` 한 줄만 부른다. 동작이 늘어도 undo 버튼 코드는 그대로다.
- 되돌릴 수 없는 송금 확인은 `undo`를 구현하지 않아 타입에서 구분되고, Invoker가 이력에 넣지 않는다. 테스트로 확인했다.
- execute나 undo가 실패하면 이력을 바꾸지 않아, 화면 상태와 이력이 어긋나지 않는다.
- Command는 저장소 인터페이스만 써서 `src/domain`에 있고 firebase를 import하지 않는다. 메모리 대역으로 테스트할 수 있다.

복잡해진 부분
- 파일 1개(`commands.ts`, 클래스 4개와 인터페이스 2개)가 늘었고, `RoundsSection`과 `TransferSection`에 `history` prop이 생겼다.
- 이력은 React 상태가 아니라서, RoundsSection이 run/undo 뒤에 `setUndoLabel(history.nextUndoLabel)`로 버튼 이름을 옮겨 다시 그린다.

한계
- **이력은 화면 메모리에만 있다.** 새로고침하거나 다른 이벤트로 가면 사라진다. 다른 기기나 다른 멤버의 동작은 되돌릴 수 없다.
- **정산이 시작되면 되돌리기 버튼이 숨겨진다**(`editable`이 false). 이력은 남아 있어도 Rules가 event open이 아닐 때 지출 수정을 거절한다.
- **다른 멤버가 같은 지출을 바꾼 경우는 확인하지 않는다.** 예: 내가 추가한 지출을 방장이 이미 취소했다면 내 undo는 같은 cancelled를 다시 쓴다(결과는 같음). 내가 취소한 지출을 다른 사람이 복구한 뒤 undo하면 이미 active인 것을 다시 active로 쓴다.
- 지출 추가와 취소 사이에 화면은 `load()`로 다시 읽는다(실시간 아님, 변경 전과 같음).
- 송금 완료(`markSent`, pending → sent)는 SPEC 6절 Command 적용 범위에 없어서 Command로 바꾸지 않았다.
