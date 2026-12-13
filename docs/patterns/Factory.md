# Factory Method 패턴: 분할과 정산 전략 생성 (#27, Factory Method 보완)

> **보완 내역.** 처음 구현(#27)은 `DefaultStrategyFactory` 한 클래스가 `switch`로 전략을 골라 `new`하는 구조였다.
> 수업 자료 07-02는 이 형태를 Simple Factory로 구분하고 "상속에 의한 다형적 생성 확장 포인트가 없다"고 설명한다.
> 그래서 07-02의 Factory Method 구조(Product, ConcreteProduct, Creator, ConcreteCreator)로 바꿨다.
> 아래 1~ 절은 #27 당시 기록이다.

## 0. 수업 자료 07-02 기준 구조

| 역할 (07-02) | 우리 코드 | 하는 일 |
|---|---|---|
| Product | `SplitStrategy`, `SettlementStrategy` | 전략 인터페이스 |
| ConcreteProduct | `EqualSplitStrategy`, `CustomSplitStrategy`, `PairwiseSettlementStrategy`, `ReducedSettlementStrategy` | 실제 계산 |
| Creator | `SplitStrategyCreator`, `SettlementStrategyCreator` (추상 클래스) | factory method `createStrategy()`를 선언하고, 만든 전략을 쓰는 상위 알고리즘(`computeShares`, `settle`)을 가진다 |
| ConcreteCreator | `EqualSplitCreator`, `CustomSplitCreator`, `PairwiseSettlementCreator`, `ReducedSettlementCreator` | `createStrategy()`를 오버라이드해 구체 전략을 `new`한다. **`new`는 여기에만 있다** |
| Client | `DefaultStrategyFactory` → 화면(`RoundsSection`, `StartSettlementSection`), Facade(`SettlementService`) | 값(splitType, settlementMode)에 맞는 Creator를 골라 factory method를 부른다 |

```mermaid
classDiagram
  class SplitStrategy { <<interface>> +split() }
  class SplitStrategyCreator { <<abstract>> +type +createStrategy()* +computeShares() }
  class EqualSplitCreator { +createStrategy() }
  class CustomSplitCreator { +createStrategy() }
  SplitStrategyCreator <|-- EqualSplitCreator
  SplitStrategyCreator <|-- CustomSplitCreator
  EqualSplitCreator ..> EqualSplitStrategy : new
  CustomSplitCreator ..> CustomSplitStrategy : new
  SplitStrategy <|.. EqualSplitStrategy
  SplitStrategy <|.. CustomSplitStrategy
  DefaultStrategyFactory o-- SplitStrategyCreator
```

### 변경 전후

| | 변경 전 (#27) | 변경 후 |
|---|---|---|
| 전략 생성 위치 | `DefaultStrategyFactory`의 `switch` 안 | 각 ConcreteCreator의 `createStrategy()` |
| 새 방식 추가 | `switch`에 `case` 추가(Factory 수정) | ConcreteProduct, ConcreteCreator를 추가하고 Creator 목록에 넣음(Factory 수정 없음, OCP) |
| 테스트 대체 | Factory 인터페이스 전체를 가짜로 작성 | 테스트용 ConcreteCreator 하나만 주입 |

호출부(`strategyFactory.createSplit`, `createSettlement`, `splitTypes`, `settlementModes`)는 그대로라서 화면과 Facade 코드는 바뀌지 않았다.

### 검증

`src/domain/strategyFactoryMethod.test.ts`
- ConcreteCreator가 자기 type, mode의 전략을 새로 만든다.
- Creator의 상위 알고리즘(`computeShares`, `settle`)이 하위 클래스가 만든 전략으로 동작한다(균등분할 10000÷3, SPEC 예시 1).
- 테스트용 `FirstPaysAllCreator`를 목록에 넣기만 하면 Factory 코드 수정 없이 새 방식이 동작한다(OCP).

기존 `strategyFactory.test.ts`는 수정 없이 그대로 통과해야 한다(호출부 동작이 같다는 근거).

---

<!-- 이전 제목: Factory 패턴: 분할과 정산 전략 생성 (#27) -->

SPEC 6절 기준: **적용 위치** 전략 생성 / **인정 조건** splitType과 settlementMode에 따라 생성 / 담당 B.

| 인정 조건 | 충족 방법 | 위치 |
|---|---|---|
| splitType에 따라 생성 | `createSplit('equal')` → `EqualSplitStrategy`, `createSplit('custom')` → `CustomSplitStrategy` | `src/domain/strategyFactory.ts` |
| settlementMode에 따라 생성 | `createSettlement('pairwise')` → `PairwiseSettlementStrategy`, `createSettlement('reduced')` → `ReducedSettlementStrategy` | `src/domain/strategyFactory.ts` |
| 실제 협력 | 화면은 폼 값(splitType, settlementMode)만 들고, 계산할 때 Factory로 전략을 만들어 Strategy Context(`computeShares`, `planSettlement`)에 넘긴다 | `src/ui/RoundsSection.tsx`, `src/ui/StartSettlementSection.tsx` |

## 1. 해결하려던 문제

### 변경 전

baseline(`0bccae2`, Strategy 병합 직후)이다. 전략 객체는 `src/domain/strategies.ts`가 모듈을 불러올 때 한 번씩 만들어 목록으로 내보냈다. **문자열(폼 값, 저장 값)을 전략으로 바꾸는 일은 화면이 직접** 했다.

`src/domain/strategies.ts`: 전략 객체를 미리 만들어 둔 목록.

```ts
export const equalSplit: SplitStrategy = new EqualSplitStrategy()
export const customSplit: SplitStrategy = new CustomSplitStrategy()
/** 화면에서 고를 수 있는 분할 방식. 첫 번째가 기본값이다. */
export const SPLIT_STRATEGIES: readonly SplitStrategy[] = [equalSplit, customSplit]
// ...
export const pairwiseSettlement: SettlementStrategy = new PairwiseSettlementStrategy()
export const reducedSettlement: SettlementStrategy = new ReducedSettlementStrategy()
/** 화면에서 고를 수 있는 정산 방식. 첫 번째가 기본값이다. */
export const SETTLEMENT_STRATEGIES: readonly SettlementStrategy[] = [pairwiseSettlement, reducedSettlement]
```

`src/ui/RoundsSection.tsx`: `<select>`의 문자열 값으로 목록을 뒤져 전략을 찾고, 못 찾으면 조용히 첫 번째(균등분할)로 대체했다.

```ts
import { computeShares, SPLIT_STRATEGIES, type SplitStrategy } from '../domain/strategies'
// ...
  // [Pattern: Strategy] Client: 사용자가 고른 분할 전략 객체를 들고 있다가 Context(computeShares)에 넘긴다.
  const [splitStrategy, setSplitStrategy] = useState<SplitStrategy>(SPLIT_STRATEGIES[0])
// ...
    setSplitStrategy(SPLIT_STRATEGIES[0])
// ...
        splitType: splitStrategy.type,
// ...
                      <select
                        value={splitStrategy.type}
                        onChange={(e) =>
                          setSplitStrategy(
                            SPLIT_STRATEGIES.find((s) => s.type === e.target.value) ?? SPLIT_STRATEGIES[0],
                          )
                        }
                      >
                        {SPLIT_STRATEGIES.map((s) => (
                          <option key={s.type} value={s.type}>
                            {SPLIT_LABEL[s.type]}
                          </option>
                        ))}
```

`src/ui/StartSettlementSection.tsx`: 미리 만든 정산 전략 객체를 상태로 들고 객체 동일성(`===`)으로 선택을 표시했다.

```ts
import { SETTLEMENT_STRATEGIES, type SettlementStrategy } from '../domain/strategies'
// ...
  const [strategy, setStrategy] = useState<SettlementStrategy>(SETTLEMENT_STRATEGIES[0])
// ...
      const plan = planSettlement(expenses, strategy)
// ...
            {SETTLEMENT_STRATEGIES.map((s) => (
              <label key={s.mode}>
                <input type="radio" name="settlementMode" checked={strategy === s} onChange={() => setStrategy(s)} />{' '}
                {MODE_LABEL[s.mode]}
              </label>
            ))}
```

### 문제점

1. **문자열 → 전략 변환이 화면에 있다.** "splitType 값으로 어떤 전략을 쓸지"라는 규칙이 `RoundsSection`의 `onChange` 안에 `SPLIT_STRATEGIES.find(...)`로 들어 있다. 같은 변환이 필요한 다른 곳(예: 저장된 지출의 `splitType`, 이벤트의 `settlementMode`로 전략을 다시 만들 때)은 이 코드를 복사해야 한다.
2. **모르는 값을 조용히 대체한다.** `?? SPLIT_STRATEGIES[0]` 때문에 지원하지 않는 값이 들어와도 오류 없이 균등분할이 된다. 잘못된 값이 다른 방식으로 계산될 수 있다.
3. **화면이 전략 객체의 정체성에 기댄다.** 정산 선택 표시는 `strategy === s`처럼 미리 만든 객체와 같은 객체인지로 판단한다. 다른 경로로 만든 같은 방식의 전략이면 선택 표시가 깨진다.
4. **두 화면의 방식이 다르다.** 분할은 문자열로 찾고, 정산은 객체를 직접 들고 있다. SPEC 인정 조건("splitType과 settlementMode에 따라 생성")을 수행하는 단일 지점이 없다.

## 2. 선택 이유와 다른 방법과의 차이

| 방법 | 내용 | 차이 / 선택하지 않은 이유 |
|---|---|---|
| 그대로 둠 | 화면에서 목록 `find` | 위 문제 1~4가 남고, 값에 따라 생성하는 주체가 없어 SPEC 인정 조건을 만족하지 못한다 |
| 조회 표(`Record<SplitType, SplitStrategy>`) | 미리 만든 객체를 키로 찾기 | 짧지만 "생성"이 아니라 조회이고, 인터페이스가 없어 호출부가 표의 구현에 묶인다. 모르는 값 처리도 호출부마다 해야 한다 |
| 전략 클래스에 정적 메서드(`SplitStrategy.of(type)`) | 생성 책임을 전략 쪽에 둠 | TypeScript 인터페이스에는 정적 메서드를 둘 수 없어 별도 클래스가 필요하다. 분할과 정산이 따로 놀게 된다 |
| 추상 팩토리(분할·정산 묶음 계열) | 계열별 팩토리 | 지금은 계열이 하나라 과하다 |
| **Factory 인터페이스 + 구현체 (선택)** | `StrategyFactory.createSplit(type)`, `createSettlement(mode)` | 값 → 클래스 규칙과 모르는 값 거부가 한 곳에 모인다. 호출부는 인터페이스만 알고 전략 클래스 이름을 모른다 |

## 3. 구조도

```mermaid
classDiagram
    direction LR
    class StrategyFactory {
        <<interface>>
        splitTypes: SplitType[]
        settlementModes: SettlementMode[]
        createSplit(type) SplitStrategy
        createSettlement(mode) SettlementStrategy
    }
    class DefaultStrategyFactory
    StrategyFactory <|.. DefaultStrategyFactory

    class SplitStrategy { <<interface>> }
    class SettlementStrategy { <<interface>> }
    DefaultStrategyFactory ..> EqualSplitStrategy : new (equal)
    DefaultStrategyFactory ..> CustomSplitStrategy : new (custom)
    DefaultStrategyFactory ..> PairwiseSettlementStrategy : new (pairwise)
    DefaultStrategyFactory ..> ReducedSettlementStrategy : new (reduced)
    SplitStrategy <|.. EqualSplitStrategy
    SplitStrategy <|.. CustomSplitStrategy
    SettlementStrategy <|.. PairwiseSettlementStrategy
    SettlementStrategy <|.. ReducedSettlementStrategy
    DefaultStrategyFactory ..> UnknownStrategyError : 모르는 값

    RoundsSection ..> StrategyFactory : createSplit(splitType)
    RoundsSection ..> computeShares : 만든 전략 전달
    StartSettlementSection ..> StrategyFactory : createSettlement(mode)
    StartSettlementSection ..> planSettlement : 만든 전략 전달
```

## 4. 참여 요소의 역할과 관계

| 참여 요소 | 역할 | 위치 | 주석 |
|---|---|---|---|
| `StrategyFactory` | Factory 인터페이스. 만들 수 있는 값 목록과 생성 메서드 | `src/domain/strategyFactory.ts` | `// [Pattern: Factory] Factory 인터페이스` |
| `DefaultStrategyFactory` | ConcreteFactory. 값에 맞는 전략 클래스를 `new`로 만들고, 모르는 값은 `UnknownStrategyError` | `src/domain/strategyFactory.ts` | `// [Pattern: Factory] ConcreteFactory` |
| `strategyFactory` | 앱이 쓰는 인스턴스(인터페이스 타입) | `src/domain/strategyFactory.ts` | `// [Pattern: Factory] 앱이 쓰는 Factory 인스턴스` |
| `EqualSplitStrategy` 등 4개 | Product. Strategy 패턴(#26)의 ConcreteStrategy | `src/domain/strategies.ts` | (Strategy 주석) |
| `RoundsSection`, `StartSettlementSection` | Client. 폼 값만 들고 있다가 Factory로 전략을 만들어 Strategy Context에 넘긴다 | `src/ui/` | `// [Pattern: Factory] Client` |

협력 흐름(지출 추가):
1. 사용자가 "분할 방식"에서 직접입력을 고르면 `RoundsSection`의 `splitType` 상태가 `'custom'`이 된다.
2. 렌더할 때 `strategyFactory.createSplit(splitType)`으로 전략을 만든다. 입력칸 표시는 그 전략의 `needsShareInputs`로 정한다.
3. 저장할 때 그 전략을 `computeShares`(Strategy Context)에 넘기고, `splitType` 값을 그대로 저장한다.

협력 흐름(정산 시작):
1. 라디오 선택이 `mode` 상태(`'pairwise'`/`'reduced'`)를 바꾼다.
2. 시작할 때 `planSettlement(expenses, strategyFactory.createSettlement(mode))`를 부른다.

## 5. 핵심 코드와 저장소 내 위치

- Factory: [src/domain/strategyFactory.ts](../../src/domain/strategyFactory.ts)
- Product(전략): [src/domain/strategies.ts](../../src/domain/strategies.ts)
- Client: [src/ui/RoundsSection.tsx](../../src/ui/RoundsSection.tsx), [src/ui/StartSettlementSection.tsx](../../src/ui/StartSettlementSection.tsx)
- 테스트: [src/domain/strategyFactory.test.ts](../../src/domain/strategyFactory.test.ts)

```ts
// src/domain/strategyFactory.ts
// [Pattern: Factory] ConcreteFactory: 값에 맞는 전략 클래스를 골라 새로 만든다. 호출부는 전략 클래스 이름을 모른다.
export class DefaultStrategyFactory implements StrategyFactory {
  readonly splitTypes: readonly SplitType[] = SPLIT_STRATEGIES.map((s) => s.type)
  readonly settlementModes: readonly SettlementMode[] = SETTLEMENT_STRATEGIES.map((s) => s.mode)

  createSplit(type: SplitType): SplitStrategy {
    switch (type) {
      case 'equal':
        return new EqualSplitStrategy()
      case 'custom':
        return new CustomSplitStrategy()
      default:
        throw new UnknownStrategyError('분할', type)
    }
  }
  // createSettlement도 같은 형태(pairwise, reduced)
}

export const strategyFactory: StrategyFactory = new DefaultStrategyFactory()
```

```ts
// src/ui/RoundsSection.tsx (Client)
const [splitType, setSplitType] = useState<SplitType>(strategyFactory.splitTypes[0])
// [Pattern: Factory] Client: splitType으로 전략을 만들어 달라고 할 뿐, 어떤 클래스인지 모른다.
const splitStrategy = strategyFactory.createSplit(splitType)
// ...
<select value={splitType} onChange={(e) => setSplitType(e.target.value as SplitType)}>
  {strategyFactory.splitTypes.map((type) => <option key={type} value={type}>{SPLIT_LABEL[type]}</option>)}
</select>
```

```ts
// src/ui/StartSettlementSection.tsx (Client)
const plan = planSettlement(expenses, strategyFactory.createSettlement(mode))
```

## 6. 변경 전후 비교

| 항목 | 변경 전 | 변경 후 |
|---|---|---|
| 문자열 → 전략 | 화면의 `SPLIT_STRATEGIES.find(...)` | `strategyFactory.createSplit(type)` / `createSettlement(mode)` |
| 모르는 값 | 조용히 첫 번째 전략으로 대체 | `UnknownStrategyError` |
| 화면 상태 | 전략 객체(분할, 정산) | 폼 값(`splitType`, `settlementMode`) |
| 선택 표시 | `strategy === s` (객체 동일성) | `mode === m` (값 비교) |
| 선택지 목록 | 화면이 `SPLIT_STRATEGIES`, `SETTLEMENT_STRATEGIES`를 직접 사용 | `strategyFactory.splitTypes`, `settlementModes` |
| 화면이 아는 전략 관련 이름 | 목록 상수, 전략 인터페이스 | `strategyFactory`, `computeShares`, `planSettlement` |
| 화면 코드 양 | - | 2개 파일 +25/-23줄 |

**화면 동작이 같은 이유**
- 선택지의 값, 문구, 순서, 기본값(균등분할, 쌍별 정산)이 같다. Factory의 선택지는 Strategy 목록에서 그대로 가져오고, 테스트로 순서를 확인했다.
- 저장되는 `splitType`, `settlementMode` 값이 같다.
- 만든 전략은 같은 클래스이므로 계산 결과가 같다.
- 지출 폼을 열 때 균등분할로 초기화하는 동작도 같다.

**달라진 점**: `<select>`나 라디오에 없는 값이 들어오면 전에는 균등분할로 대체했고, 지금은 `UnknownStrategyError`가 난다. 화면의 선택지는 Factory 목록에서만 만들어지므로 정상 사용에서는 생기지 않는다.

**기존 코드와 테스트**: `strategies.ts`의 목록과 상수(`SPLIT_STRATEGIES`, `pairwiseSettlement` 등)는 지우지 않았다. 기존 테스트와 Factory의 선택지 순서가 이것을 쓴다. 기존 테스트는 하나도 고치지 않았다.

## 7. 검증 결과

2026-12-02, 로컬(Windows, Node)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 타입 검사와 빌드 | `npm run build` | 성공 |
| 전체 단위 테스트 | `npm test` | 113/113 통과 (기존 101 + Factory 12), 기존 테스트 수정 없음 |
| Factory 테스트 | `npx vitest run src/domain/strategyFactory.test.ts` | 12/12 통과 |
| lint | `npm run lint` | 오류 0, 경고 5 (변경 전과 같은 `set-state-in-effect` 5건) |
| 화면의 전략 목록 사용 | `grep "SPLIT_STRATEGIES\|SETTLEMENT_STRATEGIES\|Strategy()" src/ui` | 0건 |
| domain의 firebase import | `grep "firebase" src/domain/*.ts` | 0건(주석 1줄만) |

Factory 테스트 12건:
- 분할(4): equal/custom이 맞는 클래스, 모르는 splitType 거부(문구 포함), 만든 전략을 `computeShares`가 그대로 씀, 저장된 지출의 `splitType`으로 만든 전략이 저장된 균등분할을 재현
- 정산(3): pairwise/reduced가 맞는 클래스, 모르는 settlementMode 거부, **mode 값만 바꾸면 만든 전략으로 계산한 결과가 바뀜**(SPEC 예시 1: 쌍별 3건, 횟수 줄이기 1건)
- 공통(5): 선택지 순서와 기본값, 모든 선택지를 만들 수 있고 type/mode가 일치, 선택지가 Strategy 목록과 일치, 부를 때마다 새 객체, `strategyFactory`가 `DefaultStrategyFactory`

테스트가 실제로 잡아내는지도 확인했다(확인 뒤 원래 코드로 되돌림).
- `createSplit('custom')`이 `EqualSplitStrategy`를 만들게 바꾸면 3건 실패
- 모르는 settlementMode를 쌍별로 대체하게 바꾸면 1건 실패
- 분할 선택지 순서를 바꾸면(기본값이 직접입력이 됨) 2건 실패

**확인하지 않은 것**
- 실제 브라우저에서 분할 방식 선택, 직접입력 칸 표시, 정산 방식 선택을 직접 조작해 보지 않았다. 빌드와 테스트로 판단했다.

## 8. 장점, 복잡해진 부분, 한계

**장점**
- splitType, settlementMode로 전략을 만드는 규칙이 한 곳에 모였다. 화면은 전략 클래스 이름과 목록을 모른다.
- 모르는 값을 조용히 대체하지 않고 오류로 드러낸다.
- 화면 상태가 폼 값(문자열)이 되어 `<select>`, 라디오와 자연스럽게 맞는다. 객체 동일성에 기대지 않는다.
- 저장된 값(`ExpenseInfo.splitType` 등)으로 전략을 다시 만들 때도 같은 Factory를 쓸 수 있다(테스트로 확인).

**복잡해진 부분**
- 파일 하나(인터페이스, 구현체, 인스턴스, 오류 클래스)가 늘었다.
- 새 방식을 추가하려면 전략 클래스, Strategy 목록, Factory의 `switch`를 함께 바꿔야 한다. 테스트("선택지의 모든 값을 만들 수 있다")가 목록과 `switch`가 어긋나면 실패한다.
- `RoundsSection`은 렌더할 때마다 분할 전략 객체를 새로 만든다. 전략은 상태가 없는 작은 객체라 비용은 무시할 만하지만, 같은 객체가 유지되지는 않는다.

**한계**
- 전략 목록 상수(`SPLIT_STRATEGIES` 등)와 Factory가 함께 있다. 기존 테스트를 고치지 않으려고 목록을 남겼고, Factory의 선택지는 그 목록을 따른다.
- 지출 목록의 "균등/직접입력" 표시(`x.splitType === 'equal' ? '균등' : '직접입력'`)는 전략 생성이 아니라 문구 선택이라 바꾸지 않았다.
- 새 방식을 저장하려면 `SplitType`/`SettlementMode` 타입과 Firestore Rules의 허용 값도 바꿔야 한다(Strategy 문서와 같은 한계).
