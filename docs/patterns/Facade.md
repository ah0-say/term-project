# Facade 패턴: 정산 서비스 창구 (#39)

SPEC 6절 기준: **적용 위치** 서비스 창구 / **인정 조건** 여러 하위 객체를 하나의 API로 묶음 / 담당 공통.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 여러 하위 객체 | `RoundRepository`(지출 읽기), 저장된 지출 검사(`toSettlementExpense`), `StrategyFactory`(정산 전략 생성), `planSettlement`(Strategy Context, 송금 계획), `EventRepository`(한 번의 batch 저장) | `src/domain/*`, `src/data/*`, `src/services/settlementService.ts` |
| 하나의 API로 묶음 | `SettlementFacade.startSettlement(eid, mode)` 한 메서드. 화면은 이것만 부르고, 하위 객체를 import하지 않는다 | `src/services/settlementService.ts`, `src/ui/StartSettlementSection.tsx` |
| 실제 동작 | 화면이 쓰는 인스턴스 `settlementService`를 실제 저장소와 Factory로 조립한다 | `src/services/services.ts` |

## 1. 해결하려던 문제

### 변경 전

baseline(`origin/ah0say` `35c7f0b`, Command 병합 후)의 `src/ui/StartSettlementSection.tsx`는 정산 시작 버튼 하나를 처리하려고 하위 객체 다섯 가지를 직접 import하고, 부르는 순서와 검사 규칙까지 화면 안에 갖고 있었다.

`src/ui/StartSettlementSection.tsx` (변경 전) — import와 검사 함수:

```tsx
import { useState } from 'react'
import { eventRepository, roundRepository } from '../data/repositories'
import { planSettlement } from '../domain/startSettlementPlan'
import { strategyFactory } from '../domain/strategyFactory'
import type { ExpenseInfo, SettlementExpense, SettlementMode } from '../domain/types'

// 베이스라인: 화면과 입력 검사를 이 컴포넌트에 모아 둔다.
// 정산 시작(SPEC 4절): events 갱신과 transfers 생성은 EventRepository가 한 번의 writeBatch로 처리한다.

/** writeBatch는 한 번에 500건까지라서 events 1건을 포함해 여유를 두고 제한한다. */
const MAX_TRANSFERS = 400

const MODE_LABEL: Record<SettlementMode, string> = {
  pairwise: '기본 정산 (쌍별 상계)',
  reduced: '송금 횟수 줄이기 (근사)',
}

/** 화면에 그대로 보여 줄 수 있는 입력 오류. */
class InputError extends Error {}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

/**
 * 저장된 지출은 Rules가 shares 합계와 정수 여부를 검사하지 못하므로 계산 전에 검사한다.
 * 타입(문자열, 상태 값)은 ExpenseDocAdapter가 이미 정리했다.
 */
function toSettlementExpense(expense: ExpenseInfo): SettlementExpense {
  const { amount, payerId, shares, status } = expense
  const values = Object.values(shares)
  if (!Number.isSafeInteger(amount) || values.some((v) => !Number.isSafeInteger(v) || v < 0)) {
    throw new InputError('금액 형식이 올바르지 않은 지출이 있어 정산을 시작할 수 없습니다.')
  }
  const sum = values.reduce((a, b) => a + b, 0)
  if (status === 'active' && sum !== amount) {
    throw new InputError('분담 합계가 총액과 다른 지출이 있어 정산을 시작할 수 없습니다.')
  }
  return { amount, payerId, shares, status }
}
```

`src/ui/StartSettlementSection.tsx` (변경 전) — 정산 시작 핸들러:

```tsx
  async function handleStart() {
    if (starting) return
    setStarting(true)
    setError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽고 쓴다. Firestore 경로와 batch는 모른다.
      const rounds = await roundRepository.listWithExpenses(eid)
      const expenses = rounds.flatMap((round) => round.expenses.map(toSettlementExpense))
      // [Pattern: Factory] Client: settlementMode로 전략을 만들어 달라고 할 뿐, 어떤 클래스인지 모른다.
      // [Pattern: Strategy] Client: 만들어진 전략을 Context(planSettlement)에 넘긴다.
      const plan = planSettlement(expenses, strategyFactory.createSettlement(mode))
      if (plan.transfers.length > MAX_TRANSFERS) {
        throw new InputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.')
      }
      await eventRepository.startSettlement(eid, plan)
      // 화면 갱신은 이벤트 Store가 알린다(status가 바뀌면 이 영역이 사라진다).
      setConfirming(false)
    } catch (err) {
      console.error(err)
      if (err instanceof InputError) {
        setError(err.message)
      } else if (errorCode(err) === 'permission-denied') {
        // 방장이 아니거나, 이미 정산이 시작됐거나, 지출을 읽을 권한이 없을 때 거절된다.
        setError('정산을 시작할 수 없습니다. 방장만 진행 중인 이벤트에서 시작할 수 있습니다. 화면을 새로고침해 주세요.')
      } else {
        setError('정산을 시작하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setStarting(false)
    }
  }
```

선택지 목록도 Factory에서 직접 읽었다: `{strategyFactory.settlementModes.map((m) => (`.

### 문제점

- **화면이 서비스 창구 역할까지 했다.** 버튼 하나를 처리하려고 저장소 2개, 전략 Factory, 송금 계획 계산(Strategy Context), 저장된 지출 검사, batch 건수 제한을 화면이 직접 알고 정해진 순서로 불렀다. 화면의 원래 일(입력, 확인 단계, 오류 문구)과 업무 절차가 한 컴포넌트에 섞여 있었다.
- **업무 규칙이 화면 파일에 묶여 있었다.** "저장된 지출의 분담 합계 검사"와 "송금 400건 제한"은 화면과 관계없는 정산 규칙인데 React 컴포넌트 안에 있어, 화면을 그리지 않고는 실행하거나 테스트할 수 없었다(이 검사들에는 테스트가 없었다).
- **같은 절차를 다른 곳에서 쓰려면 복사해야 했다.** 실제로 `src/data/firestoreRepositories.test.ts`의 흐름 테스트는 "StartSettlementSection과 같은 순서"라는 주석을 달고 같은 호출 순서를 다시 적었다(검사와 건수 제한은 빠진 채로).
- 참고: 다른 화면(RoundsSection, TransferSection 등)도 저장소를 직접 부르지만, 대부분 저장소 메서드 하나를 부르는 것이라 묶을 하위 객체가 여러 개가 아니다. 여러 하위 객체를 순서대로 부르는 곳은 정산 시작이 가장 뚜렷했다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 택하지 않은 이유 |
|---|---|---|
| 그대로 두기 | 화면이 하위 객체를 직접 조합 | 위 문제 그대로. 규칙을 화면 없이 테스트할 수 없다 |
| 커스텀 훅(`useStartSettlement`) | 절차를 React 훅으로 옮김 | 여전히 React에 묶여 화면 밖(테스트, 다른 화면)에서 그냥 부를 수 없다. 로딩·오류 상태까지 섞인다 |
| 저장소에 넣기(`EventRepository.startSettlementFromExpenses`) | 저장소가 지출을 읽고 계산까지 | 저장소는 Firestore 접근만 맡는다(Repository 패턴). 계산과 전략 선택을 데이터 계층에 넣으면 계층이 섞인다 |
| 도메인 함수 하나로 합치기 | `planSettlement`가 검사까지 | 계산은 순수 함수로 두고 싶다. 읽기와 저장(비동기, 저장소)은 도메인에 넣을 수 없다 |
| **Facade (선택)** | `SettlementService`가 하위 객체를 받아 한 메서드로 묶음 | 화면은 창구 하나만 안다. 하위 객체는 생성자로 받아 대역으로 바꿔 테스트할 수 있다. 하위 객체들은 바뀌지 않고 그대로 쓰인다 |

## 3. 구조도

```mermaid
classDiagram
    class StartSettlementSection {
        handleStart()
    }
    class SettlementFacade {
        <<interface>>
        +settlementModes
        +startSettlement(eid, mode) Promise~void~
    }
    class SettlementService {
        -sub: SettlementSubsystems
        +settlementModes
        +startSettlement(eid, mode)
    }
    class RoundRepository {
        <<interface>>
        +listWithExpenses(eid)
    }
    class StrategyFactory {
        <<interface>>
        +settlementModes
        +createSettlement(mode)
    }
    class planSettlement {
        <<function, Strategy Context>>
    }
    class toSettlementExpense {
        <<function, 저장된 지출 검사>>
    }
    class EventRepository {
        <<interface>>
        +startSettlement(eid, plan)
    }

    StartSettlementSection --> SettlementFacade : 이것만 부름
    SettlementFacade <|.. SettlementService
    SettlementService --> RoundRepository : 1. 지출 읽기
    SettlementService --> toSettlementExpense : 2. 검사
    SettlementService --> StrategyFactory : 3. 전략 생성
    SettlementService --> planSettlement : 4. 송금 계획
    SettlementService --> EventRepository : 5. batch 저장
```

호출 순서:

```
StartSettlementSection.handleStart()
  └─ settlementService.startSettlement(eid, mode)            ← 화면이 아는 유일한 API
        ├─ rounds.listWithExpenses(eid)                        (RoundRepository)
        ├─ expenses.map(toSettlementExpense)                   (검사 실패 → SettlementInputError, 저장 안 함)
        ├─ strategies.createSettlement(mode)                   (StrategyFactory)
        ├─ planSettlement(expenses, strategy)                  (Strategy Context)
        ├─ transfers.length > 400 → SettlementInputError       (저장 안 함)
        └─ events.startSettlement(eid, plan)                   (EventRepository, writeBatch 1번)

조립: src/services/services.ts
  settlementService = new SettlementService({ rounds: roundRepository, events: eventRepository, strategies: strategyFactory })
```

## 4. 참여 요소의 역할과 관계

| 역할 | 코드 | 하는 일 |
|---|---|---|
| Facade 인터페이스 | `SettlementFacade` | 화면에 보이는 창구의 모양: `settlementModes`, `startSettlement(eid, mode)` |
| Facade | `SettlementService` | 하위 객체를 생성자로 받아, 정해진 순서로 부르고 규칙(검사, 건수 제한)을 적용한다 |
| Subsystem | `RoundRepository`, `EventRepository` | 지출 읽기, 이벤트 갱신과 송금 생성 저장. Facade를 모른다 |
| Subsystem | `StrategyFactory`, `planSettlement` | 정산 방식에 맞는 전략 생성, 송금 계획 계산. Facade를 모른다 |
| 조립 지점 | `src/services/services.ts` | 실제 저장소와 Factory로 Facade 인스턴스를 만들어 인터페이스 타입으로 내보낸다 |
| Client | `StartSettlementSection` | 입력(정산 방식), 확인 단계, 오류 문구만 다룬다. `SettlementInputError`면 message를, `permission-denied`면 권한 문구를 보여 준다 |

하위 객체들은 Facade 없이도 그대로 쓸 수 있다(다른 화면과 테스트는 저장소를 직접 쓴다). Facade는 하위 객체를 감추는 것이 아니라 "정산 시작"이라는 절차의 창구를 하나로 만든다.

## 5. 핵심 코드와 저장소 내 위치

| 파일 | 내용 |
|---|---|
| [src/services/settlementService.ts](../../src/services/settlementService.ts) | `SettlementFacade`, `SettlementInputError`, `MAX_TRANSFERS`, `toSettlementExpense`(화면에서 옮김), `SettlementSubsystems`, `SettlementService` |
| [src/services/services.ts](../../src/services/services.ts) | 조립 지점: `settlementService` 인스턴스 |
| [src/ui/StartSettlementSection.tsx](../../src/ui/StartSettlementSection.tsx) | Client: `settlementService.startSettlement(eid, mode)`, `settlementService.settlementModes` |

Facade (`src/services/settlementService.ts`):

```ts
export class SettlementService implements SettlementFacade {
  private readonly sub: SettlementSubsystems

  constructor(sub: SettlementSubsystems) {
    this.sub = sub
  }

  get settlementModes(): readonly SettlementMode[] {
    return this.sub.strategies.settlementModes
  }

  async startSettlement(eid: string, mode: SettlementMode): Promise<void> {
    const rounds = await this.sub.rounds.listWithExpenses(eid)
    const expenses = rounds.flatMap((round) => round.expenses.map(toSettlementExpense))
    const plan = planSettlement(expenses, this.sub.strategies.createSettlement(mode))
    if (plan.transfers.length > MAX_TRANSFERS) {
      throw new SettlementInputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.')
    }
    await this.sub.events.startSettlement(eid, plan)
  }
}
```

Client (`src/ui/StartSettlementSection.tsx`, 변경 후):

```tsx
    try {
      // [Pattern: Facade] Client: 창구 하나만 부른다. 저장소, 전략 Factory, 송금 계획 계산은 모른다.
      await settlementService.startSettlement(eid, mode)
      // 화면 갱신은 이벤트 Store가 알린다(status가 바뀌면 이 영역이 사라진다).
      setConfirming(false)
    } catch (err) {
      console.error(err)
      if (err instanceof SettlementInputError) {
        setError(err.message)
      } else if (errorCode(err) === 'permission-denied') {
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| StartSettlementSection의 import | `data/repositories`, `domain/startSettlementPlan`, `domain/strategyFactory`, `domain/types`(타입 3개) | `services/services`, `services/settlementService`, `domain/types`(타입 1개) |
| 화면이 부르는 하위 객체 | 5가지(저장소 2개, Factory, planSettlement, 검사 함수) | 창구 1개(`settlementService`) |
| 화면 파일 길이 | 126줄 | 94줄 |
| 저장된 지출 검사, 400건 제한 | 화면 안(테스트 없음) | `SettlementService` 안(테스트 있음) |
| 오류 종류 | 화면 안 `InputError` | `SettlementInputError`(메시지 문구 동일) |
| 화면 문구, 버튼, 확인 단계 | — | 바꾸지 않음 |
| 저장소에 보내는 계획 | `planSettlement` 결과 | 같음(테스트로 두 정산 방식 모두 비교) |
| lint 경고 | 4건 | 4건(같은 경고) |

## 7. 검증 결과

실행 환경: Windows 11, `npm run build`, `npm test`(Vitest 5.1.0), `npm run lint`(oxlint).

| 확인 | 결과 |
|---|---|
| `npm run build` | 성공 |
| `npm test` | 14개 파일, **170/170 통과**(기존 158 + 새로 12). 기존 테스트 기대값은 바꾸지 않았다 |
| `npm run lint` | 오류 0, 경고 4건(baseline과 같은 경고) |

새 Vitest (12건):

- `src/services/settlementService.test.ts` (11건, 하위 객체 대역. 전략 Factory와 planSettlement는 실제 것)
  - `startSettlement` 한 번이 `rounds.listWithExpenses → strategies.createSettlement → events.startSettlement` 순서로 부르고, SPEC 예시 1 결과(B→A 5000, C→A 10000, C→B 5000, settling, pendingCount 3)를 저장한다
  - pairwise, reduced 각각: 저장하는 계획이 변경 전 화면이 직접 계산하던 `planSettlement(지출, 전략)`과 같다(2건)
  - `settlementModes`는 Factory 목록과 같다
  - 지출이 없으면 송금 0건, settled 계획을 저장한다
  - 분담 합계가 다른 active 지출 → `SettlementInputError`, 저장소 저장을 부르지 않는다
  - 취소한 지출은 합계가 달라도 거절하지 않는다
  - 정수가 아니거나 음수인 금액 → `SettlementInputError`, 저장 안 함
  - 송금 401건 → `SettlementInputError`, 저장 안 함
  - 저장소 오류(`permission-denied`)는 감싸지 않고 같은 객체로 던진다
  - 모르는 정산 방식 → `UnknownStrategyError`, 저장 안 함
- `src/data/firestoreRepositories.test.ts` (1건): 실제 `FirestoreRoundRepository`, `FirestoreEventRepository`(firebase/firestore 메모리 대역)와 실제 Factory로 만든 `SettlementService`에 SPEC 예시 2를 넣어 횟수 줄이기로 시작하면, 송금 B→A 10000, C→A 15000(pending)과 이벤트 settling, settlementMode reduced, pendingCount 2가 저장된다

일부러 망가뜨려 확인(mutation, 확인 후 `git checkout`으로 되돌림):

| 망가뜨린 것 | 실패한 테스트 수 |
|---|---|
| 저장된 지출 검사를 건너뜀 | 2 |
| 400건 제한을 없앰 | 1 |
| 고른 정산 방식을 무시하고 항상 pairwise | 3 |
| 저장소 오류를 `SettlementInputError`로 감쌈 | 1 |
| 저장을 부르지 않음 | 7 |

확인하지 않은 것:

- 실제 브라우저에서 정산 시작 버튼을 눌러 보지 않았다(화면 코드는 호출 한 줄과 import만 바뀌었다).
- 실제 Firestore/에뮬레이터에서 Facade를 거친 정산 시작. Facade는 기존 `EventRepository.startSettlement`를 그대로 부르고, 그 Rules 통과는 기존 Rules 테스트가 확인한다. 이번에 Rules 테스트는 추가하지 않았다.

## 8. 장점, 복잡해진 부분, 한계

장점
- 화면은 창구 하나(`startSettlement`)와 오류 종류 하나(`SettlementInputError`)만 안다. 화면 파일이 32줄 줄었다.
- 검사와 건수 제한이 화면 밖으로 나와 처음으로 테스트가 생겼다.
- 하위 객체를 생성자로 받아, 대역으로 바꿔 호출 순서와 "실패하면 저장하지 않음"을 확인할 수 있다.
- 하위 객체(저장소, Factory, Strategy)는 고치지 않았다. Facade는 이들을 조합만 한다.

복잡해진 부분
- 파일 2개(`settlementService.ts`, `services.ts`)와 인터페이스 2개(`SettlementFacade`, `SettlementSubsystems`)가 늘었다.
- 정산 시작 절차를 보려면 화면이 아니라 서비스 파일을 열어야 한다.

한계
- **Facade는 정산 시작 한 가지 절차만 묶는다.** 다른 화면(EventListPage, JoinPage, RoundsSection, TransferSection)은 여전히 저장소와 Command를 직접 쓴다. 대부분 저장소 메서드 하나를 부르는 것이라 묶을 여러 하위 객체가 없어서 이번 범위에서 뺐다.
- 화면 몇 곳(LoginPage, EventListPage, App)은 여전히 `firebase/auth`를 직접 import한다. CLAUDE.md의 "리팩터링 단계 이후 UI에서 Firebase를 직접 import하지 않는다" 규칙은 이 PR로 다 지켜지지 않는다(인증 창구는 이번 범위 밖).
- 하위 객체를 감추지는 않는다. 화면이 마음먹으면 저장소를 직접 import할 수 있다(강제 장치 없음).
