import {
  computeShares,
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
  SETTLEMENT_STRATEGIES,
  SPLIT_STRATEGIES,
  type SettlementStrategy,
  type SharesResult,
  type SplitStrategy,
} from './strategies'
import type { SettlementExpense, SettlementMode, SettlementTransfer, SplitType } from './types'

// 저장 값(splitType, settlementMode)이나 화면 입력 값(select, radio의 문자열)으로 전략 객체를 만든다.
// 호출하는 쪽은 어떤 클래스가 만들어지는지 모른다.

// [Pattern: Factory] Factory 인터페이스: splitType과 settlementMode로 전략을 만든다.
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

// [Pattern: Factory] ConcreteFactory: 값에 맞는 전략 클래스를 골라 새로 만든다. 호출부는 전략 클래스 이름을 모른다.
export class DefaultStrategyFactory implements StrategyFactory {
  // 선택지 순서는 Strategy 단계에서 정한 목록을 그대로 따른다.
  readonly splitTypes: readonly SplitType[] = SPLIT_STRATEGIES.map((s) => s.type)
  readonly settlementModes: readonly SettlementMode[] = SETTLEMENT_STRATEGIES.map((s) => s.mode)

  createSplit(type: SplitType): SplitStrategy {
    switch (type) {
      case 'equal':
        return new EqualSplitStrategy()
      case 'custom':
        return new CustomSplitStrategy()
      default:
        // 타입 밖의 값(저장된 문서, 화면 입력)이 들어올 수 있으므로 런타임에도 막는다.
        throw new UnknownStrategyError('분할', type)
    }
  }

  createSettlement(mode: SettlementMode): SettlementStrategy {
    switch (mode) {
      case 'pairwise':
        return new PairwiseSettlementStrategy()
      case 'reduced':
        return new ReducedSettlementStrategy()
      default:
        throw new UnknownStrategyError('정산', mode)
    }
  }
}

// [Pattern: Factory] 앱이 쓰는 Factory 인스턴스. 호출부는 인터페이스 타입으로만 받는다.
export const strategyFactory: StrategyFactory = new DefaultStrategyFactory()

// 수업 자료 07-02 Factory Method 구조로 옮기는 중이다. Creator가 전략을 만들고, 다음 단계에서 Factory가 Creator를 쓰도록 바꾼다.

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
