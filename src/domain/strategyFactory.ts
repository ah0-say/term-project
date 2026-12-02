import {
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
  SETTLEMENT_STRATEGIES,
  SPLIT_STRATEGIES,
  type SettlementStrategy,
  type SplitStrategy,
} from './strategies'
import type { SettlementMode, SplitType } from './types'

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
