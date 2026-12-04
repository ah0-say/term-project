# Composite 패턴: 이벤트, 차수, 지출의 합계와 분담액 (#32)

SPEC 6절 기준: **적용 위치** 이벤트, 차수, 지출의 합계와 분담액 / **인정 조건** 공통 인터페이스로 잎과 합성 객체를 동일하게 처리 / 담당 B.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| 공통 인터페이스 | `ExpenseComponent`(`total()`, `shares()`) | `src/domain/expenseTree.ts` |
| 잎 | `ExpenseLeaf`: 지출 하나 | `src/domain/expenseTree.ts` |
| 합성 객체 | `ExpenseGroup`: 차수(지출들의 묶음)와 이벤트(차수 묶음들의 묶음) | `src/domain/expenseTree.ts` |
| 동일하게 처리 | `ExpenseGroup`은 자식이 잎인지 묶음인지 구분하지 않고 `total()`, `shares()`를 부른다. 화면은 차수 묶음과 이벤트 묶음에 같은 `total()`을 묻는다 | `src/domain/expenseTree.ts`, `src/ui/RoundsSection.tsx` |

## 1. 해결하려던 문제

### 변경 전

baseline(`8dbf382`, State 병합 직후)의 `src/ui/RoundsSection.tsx`이다. 차수 합계와 이벤트 합계를 화면 컴포넌트 안에서 서로 다른 코드로 계산했다.

```ts
  const activeTotal = (round: Round) =>
    round.expenses.filter((x) => x.status === 'active').reduce((sum, x) => sum + x.amount, 0)
  const eventTotal = rounds.reduce((sum, r) => sum + activeTotal(r), 0)
// ...
            <p className="muted">이벤트 합계: {won(eventTotal)} (취소한 지출 제외)</p>
// ...
              <h3>
                {round.title} <span className="muted">· {won(activeTotal(round))}</span>
              </h3>
```

### 문제점

1. **합계 규칙이 화면 컴포넌트 안에 있다.** "취소한 지출은 빼고 더한다"는 규칙이 `RoundsSection`의 지역 함수에 있어서, 다른 곳(예: 보고서, 이벤트 목록의 합계)에서 쓰려면 복사해야 하고 단위 테스트를 할 수 없었다.
2. **단계마다 계산 방식이 다르다.** 지출은 `x.amount`(+ status 필터), 차수는 `filter().reduce()`, 이벤트는 `activeTotal`을 다시 `reduce()`했다. 단계가 하나 늘면(예: 차수 안의 세부 묶음) 새 함수가 또 필요하다.
3. **분담액 합계가 없다.** SPEC 6절은 Composite 적용 위치로 "합계와 분담액"을 정했지만, 사람별 분담액을 단계별로 더하는 코드는 없었다.
4. SPEC 인정 조건(공통 인터페이스로 잎과 합성 객체를 동일하게 처리)을 만족하는 구조가 없었다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 화면의 `activeTotal`, `eventTotal` | 위 문제 1~4가 남고 SPEC 인정 조건을 만족하지 못한다 |
| 순수 함수(`roundTotal`, `eventTotal`, `eventShares`)로 분리 | 단계별 함수 | 테스트는 가능해지지만 단계마다 함수가 따로 있다. 잎과 묶음을 같은 방식으로 다루지 않는다 |
| 지출 배열을 평탄화해 한 번에 계산 | 모든 지출을 모아 `reduce` | 간단하지만 차수 단위 합계가 필요할 때마다 다시 걸러야 하고, 계층 구조가 코드에 드러나지 않는다 |
| **Composite (선택)** | 지출=잎, 차수·이벤트=묶음, 같은 `total()`/`shares()` | 계산 규칙이 잎 하나(취소 제외)와 묶음 하나(자식 합)에만 있다. 어느 단계든 같은 메서드로 묻고, 묶음 안에 묶음을 넣는 깊이에 제한이 없다 |

차수와 이벤트를 별도 클래스로 나누지 않고 `ExpenseGroup` 하나로 둔 이유: 두 단계 모두 "자식의 합"이라는 같은 동작만 하기 때문이다. 단계를 구분하는 일(어떤 지출이 어느 차수에 속하는지)은 트리를 만드는 `buildRoundTree`, `buildEventTree`가 맡는다.

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class ExpenseComponent {
        <<interface>>
        total() number
        shares() Shares
    }
    class ExpenseLeaf {
        -expense: amount, shares, status
        total()
        shares()
    }
    class ExpenseGroup {
        -children: ExpenseComponent[]
        total()
        shares()
    }
    ExpenseComponent <|.. ExpenseLeaf
    ExpenseComponent <|.. ExpenseGroup
    ExpenseGroup o--> "0..*" ExpenseComponent : children

    RoundsSection ..> ExpenseGroup : 차수 묶음, 이벤트 묶음의 total()
    buildRoundTree ..> ExpenseLeaf : 지출마다
    buildEventTree ..> buildRoundTree : 차수마다
```

화면에서 만드는 트리(이벤트 > 차수 > 지출):

```
이벤트 ExpenseGroup ─┬─ 1차 ExpenseGroup ─── 점심 ExpenseLeaf (active)
                     ├─ 2차 ExpenseGroup ─┬─ 카페 ExpenseLeaf (active)
                     │                    └─ 취소한 지출 ExpenseLeaf (cancelled → 0)
                     └─ 3차 ExpenseGroup ─── ExpenseLeaf ...
total(): 이벤트 → 각 차수 → 각 지출 순서로 같은 메서드를 부른다
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `ExpenseComponent` | Component. 잎과 묶음이 함께 따르는 인터페이스 | `src/domain/expenseTree.ts` | `// [Pattern: Composite] Component` |
| `ExpenseLeaf` | Leaf. 지출 하나. active면 금액과 분담액, 취소면 0과 빈 분담액 | `src/domain/expenseTree.ts` | `// [Pattern: Composite] Leaf` |
| `ExpenseGroup` | Composite. 자식 목록을 갖고, 자식이 무엇이든 같은 메서드를 불러 더한다 | `src/domain/expenseTree.ts` | `// [Pattern: Composite] Composite` |
| `buildRoundTree`, `buildEventTree` | 저장소가 준 차수·지출 데이터로 트리를 만든다 | `src/domain/expenseTree.ts` | - |
| `RoundsSection` | Client. 차수 묶음과 이벤트 묶음에 같은 `total()`을 묻는다 | `src/ui/RoundsSection.tsx` | `// [Pattern: Composite] Client` |

협력 흐름(화면의 합계 표시):
1. `RoundsSection`이 저장소에서 받은 차수마다 `buildRoundTree(round)`로 차수 묶음을 만든다. 지출마다 `ExpenseLeaf`가 하나씩 들어간다.
2. 그 차수 묶음들을 자식으로 `new ExpenseGroup([...])` 이벤트 묶음을 만든다.
3. 차수 제목 옆에는 차수 묶음의 `total()`을, 맨 위에는 이벤트 묶음의 `total()`을 보여 준다. 이벤트 묶음은 차수 묶음에, 차수 묶음은 잎에 같은 `total()`을 부른다.

## 5. 핵심 코드와 저장소 내 위치

- Component, Leaf, Composite, 트리 생성: [src/domain/expenseTree.ts](../../src/domain/expenseTree.ts)
- Client: [src/ui/RoundsSection.tsx](../../src/ui/RoundsSection.tsx)
- 테스트: [src/domain/expenseTree.test.ts](../../src/domain/expenseTree.test.ts)

```ts
// src/domain/expenseTree.ts
// [Pattern: Composite] Leaf: 지출 하나. 취소한 지출은 합계와 분담액에 들어가지 않는다.
export class ExpenseLeaf implements ExpenseComponent {
  // ...
  total(): number {
    return this.expense.status === 'active' ? this.expense.amount : 0
  }
  shares(): Shares {
    return this.expense.status === 'active' ? { ...this.expense.shares } : {}
  }
}

// [Pattern: Composite] Composite: 자식(지출 또는 다른 묶음)을 가진 묶음. 차수와 이벤트가 이 클래스다.
export class ExpenseGroup implements ExpenseComponent {
  // ...
  total(): number {
    return this.children.reduce((sum, child) => sum + child.total(), 0)
  }
  shares(): Shares {
    const merged: Shares = {}
    for (const child of this.children) {
      for (const [uid, amount] of Object.entries(child.shares())) {
        merged[uid] = (merged[uid] ?? 0) + amount
      }
    }
    return merged
  }
}
```

```tsx
// src/ui/RoundsSection.tsx (Client)
// [Pattern: Composite] Client: 차수 묶음과, 그 차수 묶음들을 자식으로 가진 이벤트 묶음에 같은 total()을 묻는다.
const roundTrees = new Map(rounds.map((round) => [round.id, buildRoundTree(round)]))
const eventTree = new ExpenseGroup([...roundTrees.values()])
// ...
<p className="muted">이벤트 합계: {won(eventTree.total())} (취소한 지출 제외)</p>
// ...
{round.title} <span className="muted">· {won(roundTrees.get(round.id)?.total() ?? 0)}</span>
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 합계 규칙 위치 | `RoundsSection` 지역 함수 2개 | `ExpenseLeaf`(취소 제외), `ExpenseGroup`(자식 합) |
| 단계별 계산 | 차수 `filter().reduce()`, 이벤트 `reduce(activeTotal)` | 모든 단계가 `total()` |
| 이벤트 합계 | 차수 합계를 다시 더하는 별도 함수 | 차수 묶음을 자식으로 가진 묶음의 `total()` |
| 분담액 합계 | 없음 | `shares()`(모든 단계) |
| 단위 테스트 | 불가(화면 안) | 10건 |
| 화면 코드 | - | `RoundsSection.tsx` +6/-5줄 |

**화면 동작이 같은 이유**: 화면에 보이는 값은 차수 합계와 이벤트 합계 두 가지이고, 둘 다 "active 지출 금액의 합"이다. 테스트에 변경 전 `activeTotal`, `eventTotal`을 그대로 옮겨 두고, 취소한 지출이 섞인 SPEC 예시 2 데이터에서 차수마다, 이벤트 전체에서 같은 값(65000원)인지 확인했다. 문구와 위치는 바꾸지 않았다.

## 7. 검증 결과

2026-12-04, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 134/134 통과 (기존 124 + Composite 10), 기존 테스트 수정 없음 |
| Composite 테스트 | `npx vitest run src/domain/expenseTree.test.ts` | 10/10 통과 |
| lint | `npm run lint` | 오류 0, 경고 5 (변경 전과 같은 `set-state-in-effect` 5건) |
| 화면의 합계 함수 | `grep "activeTotal\|eventTotal" src/ui` | 0건 |

Composite 테스트 10건:
- 잎(2): active/취소 지출의 합계와 분담액, 돌려준 분담액을 고쳐도 원래 지출이 바뀌지 않음
- 묶음(4): 차수와 이벤트 합계 = 변경 전 화면 계산, 사람별 분담액(SPEC 예시 2: A 25000, B 25000, C 15000), 분담액 합 = 합계, 빈 묶음
- 동일 처리(4):
  - 같은 함수가 지출, 차수, 이벤트에 모두 쓰임
  - 자식으로 잎과 묶음을 섞어도 같은 결과
  - 묶음을 3단계 더 깊게 넣어도 같은 결과
  - 묶음이 자식(묶음, 잎)에 같은 `total()`을 차례로 부름

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- 잎이 취소한 지출도 세게 바꾸면 5건 실패
- 묶음이 자식 묶음을 무시하고 잎만 세게 바꾸면 6건 실패
- 분담액을 더하지 않고 덮어쓰게 바꾸면 3건 실패

**확인하지 않은 것**
- 실제 브라우저에서 차수와 지출을 추가·취소하며 합계가 바뀌는 화면을 직접 확인하지 않았다. 변경 전 계산과의 비교 테스트와 빌드로 판단했다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- 합계 규칙이 잎과 묶음 두 곳에만 있고, 어느 단계든 같은 메서드로 묻는다.
- 묶음 안에 묶음을 넣을 수 있어, 단계가 늘어도(예: 차수 안의 세부 묶음) 새 계산 코드가 필요 없다.
- 합계와 분담액을 화면 없이 단위 테스트할 수 있다.

**복잡해진 부분**
- 두 줄짜리 계산이 인터페이스 1개, 클래스 2개, 트리 생성 함수 2개가 되었다.
- 화면은 렌더할 때마다 트리를 새로 만든다. 지출 수가 적어 비용은 무시할 만하지만, 같은 계산을 캐시하지는 않는다.

**한계**
- **`shares()`(사람별 분담액)는 아직 화면에서 쓰지 않는다.** 변경 전 화면에 분담액 표시가 없었고, 이번 작업은 "기존 화면이 이전과 똑같이 동작"해야 해서 표시를 추가하지 않았다. `shares()`는 테스트로만 실행된다. 화면에 "사람별 분담 합계"를 보여 주려면 별도 작업이 필요하다.
- 정산 계산(`settlePairwise`, `settleReduced`)은 결제자별 채무가 필요해 트리를 쓰지 않는다. 트리는 합계와 분담액만 답한다.
- 금액이 정수인지, 분담액 합이 금액과 같은지는 트리가 검사하지 않는다. 그 검사는 저장 전(`computeShares`)과 정산 시작 전(`StartSettlementSection`)에 따로 한다.
