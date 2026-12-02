import { describe, expect, it } from 'vitest'
import { splitEqual } from './split'
import { planSettlement } from './startSettlementPlan'
import {
  computeShares,
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
  SETTLEMENT_STRATEGIES,
  SPLIT_STRATEGIES,
} from './strategies'
import { DefaultStrategyFactory, strategyFactory, UnknownStrategyError, type StrategyFactory } from './strategyFactory'
import type { ExpenseInfo, SettlementExpense, SettlementMode, SplitType } from './types'

const ABC = ['A', 'B', 'C']

describe('StrategyFactory: splitType으로 분할 전략 생성', () => {
  it('equal이면 EqualSplitStrategy, custom이면 CustomSplitStrategy를 만든다', () => {
    const equal = strategyFactory.createSplit('equal')
    const custom = strategyFactory.createSplit('custom')
    expect(equal).toBeInstanceOf(EqualSplitStrategy)
    expect(equal.type).toBe('equal')
    expect(custom).toBeInstanceOf(CustomSplitStrategy)
    expect(custom.type).toBe('custom')
  })

  it('지원하지 않는 splitType은 UnknownStrategyError로 거부한다', () => {
    for (const bad of ['ratio', '', undefined]) {
      expect(() => strategyFactory.createSplit(bad as SplitType)).toThrow(UnknownStrategyError)
    }
    expect(() => strategyFactory.createSplit('ratio' as SplitType)).toThrow('알 수 없는 분할 방식입니다: ratio')
  })

  it('만든 분할 전략은 Context(computeShares)에서 그대로 쓰인다', () => {
    expect(computeShares(strategyFactory.createSplit('equal'), 10000, ABC)).toEqual({
      ok: true,
      shares: { A: 3334, B: 3333, C: 3333 },
    })
    expect(computeShares(strategyFactory.createSplit('custom'), 10000, ABC, { A: '6000', B: '4000' })).toEqual({
      ok: true,
      shares: { A: 6000, B: 4000, C: 0 },
    })
  })

  it('저장된 지출의 splitType으로 전략을 다시 만들면 저장된 균등분할 결과가 재현된다', () => {
    // 저장소가 돌려주는 지출 도메인 객체(ExpenseInfo) 모양.
    const expense: ExpenseInfo = {
      id: 'x1',
      title: '점심',
      amount: 10000,
      payerId: 'A',
      splitType: 'equal',
      shares: splitEqual(10000, ABC),
      status: 'active',
      createdBy: 'A',
    }
    const strategy = strategyFactory.createSplit(expense.splitType)
    expect(strategy.split(expense.amount, ABC, {})).toEqual(expense.shares)
  })
})

describe('StrategyFactory: settlementMode로 정산 전략 생성', () => {
  const lunch: SettlementExpense = { amount: 30000, payerId: 'A', shares: splitEqual(30000, ABC), status: 'active' }
  const cafe: SettlementExpense = { amount: 15000, payerId: 'B', shares: splitEqual(15000, ABC), status: 'active' }

  it('pairwise면 PairwiseSettlementStrategy, reduced면 ReducedSettlementStrategy를 만든다', () => {
    expect(strategyFactory.createSettlement('pairwise')).toBeInstanceOf(PairwiseSettlementStrategy)
    expect(strategyFactory.createSettlement('reduced')).toBeInstanceOf(ReducedSettlementStrategy)
  })

  it('지원하지 않는 settlementMode는 UnknownStrategyError로 거부한다', () => {
    expect(() => strategyFactory.createSettlement('greedy' as SettlementMode)).toThrow(
      '알 수 없는 정산 방식입니다: greedy',
    )
  })

  it('settlementMode 값만 바꿔도 만든 전략으로 계산한 정산 결과가 바뀐다 (SPEC 예시 1)', () => {
    const plans = strategyFactory.settlementModes.map((mode) =>
      planSettlement([lunch, cafe], strategyFactory.createSettlement(mode)),
    )
    expect(plans.map((p) => [p.settlementMode, p.pendingCount])).toEqual([
      ['pairwise', 3],
      ['reduced', 1],
    ])
    expect(plans[1].transfers).toEqual([{ fromUid: 'C', toUid: 'A', amount: 15000 }])
  })
})

describe('StrategyFactory: 선택지와 생성 규칙', () => {
  it('선택지 순서와 기본값은 변경 전 화면과 같다 (균등분할, 쌍별 정산이 첫 번째)', () => {
    expect(strategyFactory.splitTypes).toEqual(['equal', 'custom'])
    expect(strategyFactory.settlementModes).toEqual(['pairwise', 'reduced'])
  })

  it('선택지의 모든 값을 만들 수 있고, 만든 전략의 type, mode가 그 값과 같다', () => {
    for (const type of strategyFactory.splitTypes) expect(strategyFactory.createSplit(type).type).toBe(type)
    for (const mode of strategyFactory.settlementModes) expect(strategyFactory.createSettlement(mode).mode).toBe(mode)
  })

  it('선택지는 Strategy 목록(SPLIT_STRATEGIES, SETTLEMENT_STRATEGIES)과 어긋나지 않는다', () => {
    expect(strategyFactory.splitTypes).toEqual(SPLIT_STRATEGIES.map((s) => s.type))
    expect(strategyFactory.settlementModes).toEqual(SETTLEMENT_STRATEGIES.map((s) => s.mode))
  })

  it('부를 때마다 새 전략 객체를 만든다', () => {
    expect(strategyFactory.createSplit('equal')).not.toBe(strategyFactory.createSplit('equal'))
    expect(strategyFactory.createSettlement('pairwise')).not.toBe(strategyFactory.createSettlement('pairwise'))
  })

  it('앱이 쓰는 strategyFactory는 StrategyFactory 인터페이스를 구현한 DefaultStrategyFactory다', () => {
    const factory: StrategyFactory = new DefaultStrategyFactory()
    expect(strategyFactory).toBeInstanceOf(DefaultStrategyFactory)
    expect(factory.splitTypes).toEqual(strategyFactory.splitTypes)
  })
})
