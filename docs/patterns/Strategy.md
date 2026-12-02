# Strategy 패턴: 분할 방식과 정산 방식 (#26)

SPEC 6절 기준: **적용 위치** 분할(균등, 직접입력)과 정산(쌍별, 횟수 줄이기) / **인정 조건** 공통 인터페이스, 런타임 교체 / 담당 B.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 공통 인터페이스 | 분할은 `SplitStrategy`(`split`), 정산은 `SettlementStrategy`(`settle`). 구현체 4개가 각 인터페이스를 `implements` | `src/domain/strategies.ts` |
| 런타임 교체 | 화면이 사용자가 고른 **전략 객체**를 상태로 들고 있다가 Context(`computeShares`, `planSettlement`)에 넘긴다. Context 코드는 전략 종류를 모른다 | `src/ui/RoundsSection.tsx`, `src/ui/StartSettlementSection.tsx`, `src/domain/startSettlementPlan.ts` |

같은 SPEC 표의 Factory("splitType과 settlementMode에 따라 생성")는 별도 패턴이라 이번에 만들지 않았다. 문자열로 전략을 고르는 장치 없이, 화면이 전략 객체 목록(`SPLIT_STRATEGIES`, `SETTLEMENT_STRATEGIES`)에서 직접 고른다.

## 1. 해결하려던 문제

### 변경 전

baseline(`7cf8dc2`, Repository 병합 직후)이다. 계산 자체(`splitEqual`, `settlePairwise`, `settleReduced`)는 이미 `src/domain`의 순수 함수였다. 문제는 **어떤 방식을 쓸지 고르는 코드와 직접입력 해석**이 화면과 문자열 표에 흩어져 있었다는 점이다.

`src/ui/RoundsSection.tsx`: 분할 방식을 문자열로 들고 `if`로 갈랐다. 직접입력 분담액 해석도 화면에 있었다.

```ts
import { splitEqual, validateExpenseShares } from '../domain/split'
import type { Shares } from '../domain/types'
// ...
  const [expSplitType, setExpSplitType] = useState<'equal' | 'custom'>('equal')
// ...
    let shares: Shares
    try {
      if (expSplitType === 'equal') {
        shares = splitEqual(amount, round.participantIds)
      } else {
        shares = {}
        for (const uid of round.participantIds) {
          const raw = (expCustom[uid] ?? '').trim()
          shares[uid] = raw === '' ? 0 : Number(raw)
        }
      }
    } catch (err) {
      setExpError(err instanceof Error ? err.message : '분담액을 계산하지 못했습니다.')
      return
    }

    // 합계가 총액과 같은지는 Rules로 검사할 수 없으므로 저장 전에 도메인 함수로 막는다.
    const check = validateExpenseShares(amount, shares, round.participantIds)
    if (!check.ok) {
      setExpError(check.reason)
      return
    }
// ...
        splitType: expSplitType,
// ...
                      <select
                        value={expSplitType}
                        onChange={(e) => setExpSplitType(e.target.value as 'equal' | 'custom')}
                      >
                        <option value="equal">균등분할</option>
                        <option value="custom">직접입력</option>
                      </select>
                    </label>
                    {expSplitType === 'custom' &&
```

`src/domain/startSettlementPlan.ts`: 정산 방식 문자열을 키로 하는 함수 표에서 계산 함수를 꺼냈다.

```ts
import { settlePairwise, settleReduced } from './settlement'
// ...
const SETTLE_BY_MODE: Record<SettlementMode, (e: readonly SettlementExpense[]) => SettlementTransfer[]> = {
  pairwise: settlePairwise,
  reduced: settleReduced,
}
// ...
export function planSettlement(
  expenses: readonly SettlementExpense[],
  settlementMode: SettlementMode,
): SettlementPlan {
  const settle = SETTLE_BY_MODE[settlementMode]
  // Firestore에서 읽은 값은 타입이 보장되지 않으므로 런타임에도 확인한다.
  if (!settle) throw new Error(`알 수 없는 정산 방식입니다: ${String(settlementMode)}`)
  const transfers = settle(expenses)
  return { settlementMode, transfers, ...startSettlement('open', transfers.length) }
}
```

`src/ui/StartSettlementSection.tsx`: 화면은 문자열을 들고 있다가 넘겼다.

```ts
  const [mode, setMode] = useState<SettlementMode>('pairwise')
// ...
      const plan = planSettlement(expenses, mode)
// ...
            {(Object.keys(MODE_LABEL) as SettlementMode[]).map((m) => (
              <label key={m}>
                <input type="radio" name="settlementMode" checked={mode === m} onChange={() => setMode(m)} />{' '}
                {MODE_LABEL[m]}
              </label>
            ))}
```

### 문제점

1. **분할 방식이 늘면 화면을 고쳐야 한다.** 방식 선택(`if`), 직접입력 해석, 입력칸 표시 조건(`expSplitType === 'custom'`), `<option>` 목록이 모두 `RoundsSection`에 있다. 비율분할(SPEC 8절 "여유 시")을 넣으려면 화면의 분기와 마크업을 함께 바꿔야 한다.
2. **직접입력 해석 규칙이 도메인 밖에 있다.** "빈 칸은 0원" 규칙이 화면 코드 안에 있어서 단위 테스트를 할 수 없었다.
3. **공통 인터페이스가 없다.** 분할은 `if` 분기, 정산은 함수 표로 서로 다른 방식이다. 정산 쪽 함수 표는 바꿔 끼울 수는 있지만, 방식을 문자열로 고르기 때문에 새 방식을 넣으려면 `SettlementMode` 타입과 표를 함께 고쳐야 한다.
4. **분할 결과와 검사 순서가 화면에 묶여 있다.** "분할 → 키와 합계 검사" 순서와 오류 문구 처리가 화면에 있어 다른 곳(예: 이후 Command, Facade)에서 같은 순서를 재사용할 수 없다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 화면의 `if` + 함수 표 | 위 문제 1~4가 남고, 공통 인터페이스가 없어 SPEC 인정 조건을 만족하지 못한다 |
| `switch(type)` 함수 하나 | `split(type, ...)` 안에서 분기 | 분기가 한 곳에 모이지만 새 방식마다 그 함수를 고쳐야 한다(닫혀 있지 않음). 런타임에 바꾸는 것은 객체가 아니라 문자열이다 |
| 함수 표 유지(`Record<mode, fn>`) | 지금의 정산 방식 | 함수가 인터페이스 역할을 하지만 `mode`, `needsShareInputs` 같은 전략별 속성을 함께 들 수 없다. 화면이 여전히 문자열로 분기해야 한다 |
| 전략 + Factory 동시 | 문자열로 전략 생성 | Factory는 SPEC의 별도 패턴(담당 B)이다. 이번 범위는 Strategy만이고, 화면은 객체 목록에서 직접 고르므로 Factory 없이도 동작한다 |
| **Strategy 인터페이스 + 전략 객체 + Context (선택)** | `SplitStrategy`, `SettlementStrategy`를 구현한 객체를 화면이 들고 Context에 넘김 | 새 방식은 클래스 하나를 추가하고 목록에 넣으면 된다. Context(`computeShares`, `planSettlement`)와 화면의 분기 코드는 바뀌지 않는다 |

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class SplitStrategy {
        <<interface>>
        type: SplitType
        needsShareInputs: boolean
        split(amount, participantIds, inputs) Shares
    }
    class EqualSplitStrategy
    class CustomSplitStrategy
    SplitStrategy <|.. EqualSplitStrategy
    SplitStrategy <|.. CustomSplitStrategy

    class SettlementStrategy {
        <<interface>>
        mode: SettlementMode
        settle(expenses) SettlementTransfer[]
    }
    class PairwiseSettlementStrategy
    class ReducedSettlementStrategy
    SettlementStrategy <|.. PairwiseSettlementStrategy
    SettlementStrategy <|.. ReducedSettlementStrategy

    class computeShares["computeShares() (Context)"]
    class planSettlement["planSettlement() (Context)"]
    computeShares --> SplitStrategy : split()
    planSettlement --> SettlementStrategy : settle()

    EqualSplitStrategy ..> splitEqual
    PairwiseSettlementStrategy ..> settlePairwise
    ReducedSettlementStrategy ..> settleReduced

    RoundsSection --> SplitStrategy : 고른 객체를 상태로 보관
    RoundsSection ..> computeShares
    StartSettlementSection --> SettlementStrategy : 고른 객체를 상태로 보관
    StartSettlementSection ..> planSettlement
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `SplitStrategy`, `SettlementStrategy` | Strategy 인터페이스 | `src/domain/strategies.ts` | `// [Pattern: Strategy] Strategy 인터페이스` |
| `EqualSplitStrategy`, `CustomSplitStrategy` | ConcreteStrategy(분할). 균등은 `splitEqual`에 맡기고, 직접입력은 입력칸 원문을 분담액으로 바꾼다 | `src/domain/strategies.ts` | `// [Pattern: Strategy] ConcreteStrategy` |
| `PairwiseSettlementStrategy`, `ReducedSettlementStrategy` | ConcreteStrategy(정산). 기존 `settlePairwise`, `settleReduced`에 맡긴다 | `src/domain/strategies.ts` | `// [Pattern: Strategy] ConcreteStrategy` |
| `computeShares` | Context(분할). 받은 전략으로 분할하고 키와 합계를 검사한다 | `src/domain/strategies.ts` | `[Pattern: Strategy] Context` |
| `planSettlement` | Context(정산). 받은 전략으로 송금 목록을 만들고 정산 시작 상태(`settling`/`settled`, `pendingCount`)를 정한다 | `src/domain/startSettlementPlan.ts` | `[Pattern: Strategy] Context` |
| `RoundsSection`, `StartSettlementSection` | Client. 사용자가 고른 전략 객체를 상태로 들고 Context에 넘긴다 | `src/ui/` | `// [Pattern: Strategy] Client` |

협력 흐름(지출 추가):
1. 사용자가 "분할 방식"에서 직접입력을 고르면 `RoundsSection`이 `customSplit` 객체로 상태를 바꾼다. 입력칸은 `splitStrategy.needsShareInputs`로 보인다.
2. 저장할 때 `computeShares(splitStrategy, amount, participantIds, expCustom)`를 부른다. Context는 전략이 무엇인지 모른 채 `split`을 부르고 `validateExpenseShares`로 검사한다.
3. 결과가 ok면 `splitType: splitStrategy.type`으로 저장한다.

협력 흐름(정산 시작):
1. 사용자가 라디오에서 방식을 고르면 `StartSettlementSection`이 그 전략 객체를 상태로 둔다.
2. `planSettlement(expenses, strategy)`가 `strategy.settle`로 송금 목록을 만들고, `settlementMode: strategy.mode`, `pendingCount`를 정한다.
3. 결과를 Repository가 저장한다(#25).

## 5. 핵심 코드와 저장소 내 위치

- 인터페이스, 구현체, 분할 Context: [src/domain/strategies.ts](../../src/domain/strategies.ts)
- 정산 Context: [src/domain/startSettlementPlan.ts](../../src/domain/startSettlementPlan.ts)
- Client: [src/ui/RoundsSection.tsx](../../src/ui/RoundsSection.tsx), [src/ui/StartSettlementSection.tsx](../../src/ui/StartSettlementSection.tsx)
- 테스트: [src/domain/strategies.test.ts](../../src/domain/strategies.test.ts)

```ts
// src/domain/strategies.ts
// [Pattern: Strategy] Strategy 인터페이스: 정산 방식
export interface SettlementStrategy {
  readonly mode: SettlementMode
  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[]
}

// [Pattern: Strategy] ConcreteStrategy: 송금 횟수 줄이기(근사). 최소 횟수를 보장하지 않는다.
export class ReducedSettlementStrategy implements SettlementStrategy {
  readonly mode = 'reduced'
  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[] {
    return settleReduced(expenses)
  }
}

export const SETTLEMENT_STRATEGIES: readonly SettlementStrategy[] = [pairwiseSettlement, reducedSettlement]
```

```ts
// src/domain/startSettlementPlan.ts
// [Pattern: Strategy] Context
export function planSettlement(expenses: readonly SettlementExpense[], strategy: SettlementStrategy): SettlementPlan {
  if (typeof strategy?.settle !== 'function') throw new Error(/* 알 수 없는 정산 방식 */)
  const transfers = strategy.settle(expenses)
  return { settlementMode: strategy.mode, transfers, ...startSettlement('open', transfers.length) }
}
```

```ts
// src/ui/RoundsSection.tsx (Client)
// [Pattern: Strategy] Client: 사용자가 고른 분할 전략 객체를 들고 있다가 Context(computeShares)에 넘긴다.
const [splitStrategy, setSplitStrategy] = useState<SplitStrategy>(SPLIT_STRATEGIES[0])
// ...
const result = computeShares(splitStrategy, amount, round.participantIds, expCustom)
if (!result.ok) { setExpError(result.reason); return }
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 분할 방식 선택 | 화면의 `if (expSplitType === 'equal')` | 화면이 든 `SplitStrategy` 객체, Context가 `split` 호출 |
| 직접입력 해석 | 화면 안 반복문 | `CustomSplitStrategy.split` (단위 테스트 가능) |
| 입력칸 표시 조건 | `expSplitType === 'custom'` | `splitStrategy.needsShareInputs` |
| 분할 선택지 | `<option>` 하드코딩 | `SPLIT_STRATEGIES` 목록에서 생성 |
| 정산 방식 선택 | 문자열 `mode` → `SETTLE_BY_MODE[mode]` | 화면이 든 `SettlementStrategy` 객체, Context가 `settle` 호출 |
| `planSettlement` 두 번째 인자 | `SettlementMode` 문자열 | `SettlementStrategy` 객체 |
| 새 방식 추가 | 화면 분기, 마크업, 타입, 표를 함께 수정 | 클래스 하나 추가 + 목록에 넣기 (`SplitType`/`SettlementMode` 저장 값은 추가 필요) |
| 코드 양 | - | 화면 2개 + `startSettlementPlan.ts`: +48/-57줄. 새 파일 `strategies.ts` |

**화면 동작이 같은 이유**
- 분할 선택지의 값(`equal`, `custom`)과 문구(균등분할, 직접입력)는 그대로다. 기본값(균등분할)과 지출 폼을 열 때 초기화하는 동작도 같다.
- 정산 선택지의 문구와 기본값(쌍별)도 같다.
- 저장되는 `splitType`과 `settlementMode` 값도 같다.
- `computeShares`는 변경 전 화면의 분할·검사 코드와 같은 결과와 같은 오류 문구를 낸다. 테스트에 변경 전 코드를 그대로 옮긴 비교 함수를 두고 9가지 입력(정상, 참여자 없음·중복, 합계 부족, 소수, 음수, 숫자 아님)에서 확인했다.

**기존 테스트에서 바꾼 것**: `planSettlement`의 인자가 문자열에서 전략 객체로 바뀌어, 기존 테스트 3개 파일의 호출 인자를 `'pairwise'` → `pairwiseSettlement`, `'reduced'` → `reducedSettlement`로 바꿨다(+20/-17줄, 기대값은 그대로). "알 수 없는 정산 방식은 거부한다" 테스트는 잘못된 값을 `'greedy' as SettlementMode`에서 `{ mode: 'greedy' } as unknown as SettlementStrategy`로 바꿨다.

## 7. 검증 결과

2026-12-02, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 101/101 통과 (기존 90 + Strategy 11) |
| Strategy 테스트 | `npx vitest run src/domain/strategies.test.ts` | 11/11 통과 |
| lint | `npm run lint` | 오류 0, 경고 5 (변경 전과 같은 `set-state-in-effect` 5건) |
| 화면의 방식 분기 | `grep "expSplitType\|SETTLE_BY_MODE\|splitEqual\|validateExpenseShares" src/ui src/domain/startSettlementPlan.ts` | 0건 |

Strategy 테스트 11건:
- 분할(6): 선택지 목록과 순서, 균등 전략 = `splitEqual`, 직접입력 전략의 해석(공백, 빈 칸 0원), `computeShares` = 변경 전 화면 코드(9가지 입력), `computeShares`가 받은 전략의 `split`을 한 번 부름, 테스트용 새 분할 전략(결제자 혼자 부담)을 Context가 그대로 씀
- 정산(5): 선택지 목록과 순서, 각 전략 = 기존 계산 함수, **같은 지출에 전략만 바꾸면 `planSettlement` 결과가 바뀜**(SPEC 예시 1: 쌍별 3건 / 횟수 줄이기 C→A 15000 1건), 테스트용 새 정산 전략을 Context가 그대로 씀, 전략이 아닌 값(문자열)은 거부

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- `ReducedSettlementStrategy`가 쌍별 계산을 하게 바꾸면 2건 실패
- `planSettlement`가 받은 전략을 무시하고 첫 전략으로 고정하면 2건 실패
- 직접입력에서 없는 입력칸을 숫자가 아닌 값으로 보게 바꾸면 2건 실패
- 처음 시도한 "`raw === '' ? 0 :` 제거"는 실패가 나지 않았다. `Number('')`가 0이라 동작이 같은 변경이었기 때문이다(`node -e "Number('')"` → 0으로 확인).

**확인하지 않은 것**
- 실제 브라우저에서 지출 추가(균등, 직접입력)와 정산 시작(두 방식) 화면을 직접 조작해 보지 않았다. 변경 전 코드와의 비교 테스트와 빌드로 판단했다.
- `tests/rules/repositories.test.ts`는 호출 인자만 바꿨고, 로컬에 Java가 없어 실행하지 못했다(타입 검사는 `npm run build`에서 통과).

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 분할과 정산 모두 "전략 객체를 골라 Context에 넘긴다"는 같은 구조가 되었다.
- 직접입력 해석과 "분할 → 검사" 순서가 도메인으로 옮겨져 단위 테스트가 가능해졌다.
- 새 방식(예: SPEC 8절의 비율분할)은 전략 클래스를 추가하고 목록에 넣으면 화면의 선택지와 입력칸 표시가 따라온다. Context는 바뀌지 않는다.

**복잡해진 부분**
- 계산 함수 4개를 감싸는 클래스 4개와 인터페이스 2개, 목록 상수 2개가 생겼다. 균등·쌍별·횟수 줄이기 전략은 기존 함수를 부르기만 한다.
- `planSettlement`의 인자가 객체로 바뀌어 기존 테스트 호출부 16곳(3개 파일)을 고쳤다.
- `<select>`는 문자열 값만 다루므로, 화면에서 고른 값(`e.target.value`)으로 목록에서 전략 객체를 찾는 한 줄이 있다.

**한계**
- **Factory가 없다.** 저장된 `splitType`/`settlementMode` 문자열로 전략을 다시 만드는 기능은 없다. 지출 목록의 "균등/직접입력" 표시는 아직 `x.splitType === 'equal'`로 문자열을 직접 본다. SPEC 6절 Factory 리팩터링 범위다.
- 새 방식을 저장하려면 `SplitType`/`SettlementMode` 타입, Firestore Rules의 허용 값(`splitType in ['equal', 'custom']`, `settlementMode in ['pairwise', 'reduced']`)도 함께 바꿔야 한다.
- `CustomSplitStrategy`는 `amount`를 쓰지 않는다. 합계 검사는 Context(`computeShares`)가 하고, 전략은 입력 해석만 한다.
- 화면 문구(`SPLIT_LABEL`, `MODE_LABEL`)는 화면에 두었다. 도메인 전략에 화면 문구를 넣지 않으려는 선택이다.
