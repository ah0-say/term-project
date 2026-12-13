import {
  computeShares,
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
  type SettlementStrategy,
  type SharesResult,
  type SplitStrategy,
} from './strategies'
import type { SettlementExpense, SettlementMode, SettlementTransfer, SplitType } from './types'

// 저장 값(splitType, settlementMode)이나 화면 입력 값(select, radio의 문자열)으로 전략 객체를 만든다.
// 수업 자료 07-02 Factory Method 구조를 따른다.
//   Product         = SplitStrategy, SettlementStrategy (전략 인터페이스)
//   ConcreteProduct = EqualSplitStrategy 등 (전략 클래스)
//   Creator         = SplitStrategyCreator, SettlementStrategyCreator (전략을 "어떻게 쓸지"만 안다)
//   ConcreteCreator = EqualSplitCreator 등 (전략을 "무엇으로 만들지" 결정, new는 여기에만 있다)
// 새 방식을 추가할 때는 ConcreteProduct와 ConcreteCreator를 하나씩 추가하고 목록에 넣으면 된다.
// Creator, Factory, 화면 코드는 고치지 않는다(OCP).

// ---------- 분할 전략 ----------

// [Pattern: Factory Method] Creator: 분할 전략으로 분담액을 계산하는 절차는 알지만, 어떤 전략을 만들지는 모른다.
export abstract class SplitStrategyCreator {
  /** 이 Creator가 만드는 전략의 splitType. 선택지와 저장 값으로 쓴다. */
  abstract readonly type: SplitType

  // [Pattern: Factory Method] factory method: 하위 클래스가 오버라이드해서 구체 전략을 만든다.
  abstract createStrategy(): SplitStrategy

  // [Pattern: Factory Method] Creator의 상위 알고리즘: 만든 전략으로 분할 → 키와 합계 검사를 같은 순서로 한다.
  computeShares(
    amount: number,
    participantIds: readonly string[],
    inputs: Readonly<Record<string, string>> = {},
  ): SharesResult {
    return computeShares(this.createStrategy(), amount, participantIds, inputs)
  }
}

// [Pattern: Factory Method] ConcreteCreator: 균등분할 전략을 만든다.
export class EqualSplitCreator extends SplitStrategyCreator {
  readonly type = 'equal'

  createStrategy(): SplitStrategy {
    return new EqualSplitStrategy()
  }
}

// [Pattern: Factory Method] ConcreteCreator: 직접입력분할 전략을 만든다.
export class CustomSplitCreator extends SplitStrategyCreator {
  readonly type = 'custom'

  createStrategy(): SplitStrategy {
    return new CustomSplitStrategy()
  }
}

// ---------- 정산 전략 ----------

// [Pattern: Factory Method] Creator: 정산 전략으로 송금 목록을 만드는 절차는 알지만, 어떤 전략을 만들지는 모른다.
export abstract class SettlementStrategyCreator {
  /** 이 Creator가 만드는 전략의 settlementMode. 선택지와 저장 값으로 쓴다. */
  abstract readonly mode: SettlementMode

  // [Pattern: Factory Method] factory method: 하위 클래스가 오버라이드해서 구체 전략을 만든다.
  abstract createStrategy(): SettlementStrategy

  // [Pattern: Factory Method] Creator의 상위 알고리즘: 만든 전략으로 송금 목록을 계산한다.
  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[] {
    return this.createStrategy().settle(expenses)
  }
}

// [Pattern: Factory Method] ConcreteCreator: 기본 정산(쌍별 상계) 전략을 만든다.
export class PairwiseSettlementCreator extends SettlementStrategyCreator {
  readonly mode = 'pairwise'

  createStrategy(): SettlementStrategy {
    return new PairwiseSettlementStrategy()
  }
}

// [Pattern: Factory Method] ConcreteCreator: 송금 횟수 줄이기(근사) 전략을 만든다.
export class ReducedSettlementCreator extends SettlementStrategyCreator {
  readonly mode = 'reduced'

  createStrategy(): SettlementStrategy {
    return new ReducedSettlementStrategy()
  }
}

/** 앱이 쓰는 분할 Creator 목록. 순서가 화면 선택지 순서이고 첫 번째가 기본값이다. */
export const DEFAULT_SPLIT_CREATORS: readonly SplitStrategyCreator[] = [new EqualSplitCreator(), new CustomSplitCreator()]

/** 앱이 쓰는 정산 Creator 목록. 순서가 화면 선택지 순서이고 첫 번째가 기본값이다. */
export const DEFAULT_SETTLEMENT_CREATORS: readonly SettlementStrategyCreator[] = [
  new PairwiseSettlementCreator(),
  new ReducedSettlementCreator(),
]

// ---------- 화면과 서비스가 쓰는 창구 ----------

// 호출하는 쪽(화면, Facade)은 이 인터페이스만 안다. 어떤 Creator와 전략 클래스가 쓰이는지 모른다.
export interface StrategyFactory {
  /** 만들 수 있는 분할 방식. 화면 선택지 순서이고 첫 번째가 기본값이다. */
  readonly splitTypes: readonly SplitType[]
  /** 만들 수 있는 정산 방식. 화면 선택지 순서이고 첫 번째가 기본값이다. */
  readonly settlementModes: readonly SettlementMode[]
  /** 모르는 값이면 UnknownStrategyError. */
  createSplit(type: SplitType): SplitStrategy
  /** 모르는 값이면 UnknownStrategyError. */
  createSettlement(mode: SettlementMode): SettlementStrategy
}

/** 저장 값이나 입력 값이 지원하지 않는 방식일 때 던진다. */
export class UnknownStrategyError extends Error {
  constructor(kind: '분할' | '정산', value: unknown) {
    super(`알 수 없는 ${kind} 방식입니다: ${String(value)}`)
  }
}

// 값에 맞는 Creator를 찾아 factory method를 부른다. 전략을 직접 new하지 않는다.
// 분기(switch) 대신 Creator 목록을 받으므로, 새 Creator를 넣어도 이 클래스는 바뀌지 않는다.
export class DefaultStrategyFactory implements StrategyFactory {
  readonly splitTypes: readonly SplitType[]
  readonly settlementModes: readonly SettlementMode[]
  private readonly splitCreators: ReadonlyMap<SplitType, SplitStrategyCreator>
  private readonly settlementCreators: ReadonlyMap<SettlementMode, SettlementStrategyCreator>

  constructor(
    splitCreators: readonly SplitStrategyCreator[] = DEFAULT_SPLIT_CREATORS,
    settlementCreators: readonly SettlementStrategyCreator[] = DEFAULT_SETTLEMENT_CREATORS,
  ) {
    this.splitTypes = splitCreators.map((creator) => creator.type)
    this.settlementModes = settlementCreators.map((creator) => creator.mode)
    this.splitCreators = new Map(splitCreators.map((creator) => [creator.type, creator] as const))
    this.settlementCreators = new Map(settlementCreators.map((creator) => [creator.mode, creator] as const))
  }

  /** splitType에 맞는 Creator. 모르는 값이면 UnknownStrategyError. */
  splitCreator(type: SplitType): SplitStrategyCreator {
    const creator = this.splitCreators.get(type)
    // 타입 밖의 값(저장된 문서, 화면 입력)이 들어올 수 있으므로 런타임에도 막는다.
    if (creator === undefined) throw new UnknownStrategyError('분할', type)
    return creator
  }

  /** settlementMode에 맞는 Creator. 모르는 값이면 UnknownStrategyError. */
  settlementCreator(mode: SettlementMode): SettlementStrategyCreator {
    const creator = this.settlementCreators.get(mode)
    if (creator === undefined) throw new UnknownStrategyError('정산', mode)
    return creator
  }

  createSplit(type: SplitType): SplitStrategy {
    return this.splitCreator(type).createStrategy()
  }

  createSettlement(mode: SettlementMode): SettlementStrategy {
    return this.settlementCreator(mode).createStrategy()
  }
}

// 앱이 쓰는 창구 인스턴스. 호출부는 인터페이스 타입으로만 받는다.
export const strategyFactory: StrategyFactory = new DefaultStrategyFactory()
