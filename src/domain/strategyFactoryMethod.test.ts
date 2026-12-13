import { describe, expect, it } from 'vitest'
import { splitEqual } from './split'
import {
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
  type SplitStrategy,
} from './strategies'
import {
  CustomSplitCreator,
  DEFAULT_SETTLEMENT_CREATORS,
  DEFAULT_SPLIT_CREATORS,
  DefaultStrategyFactory,
  EqualSplitCreator,
  PairwiseSettlementCreator,
  ReducedSettlementCreator,
  SplitStrategyCreator,
  UnknownStrategyError,
} from './strategyFactory'
import type { SettlementExpense, SplitType } from './types'

const ABC = ['A', 'B', 'C']

describe('Factory Method: ConcreteCreator가 구체 전략을 만든다', () => {
  it('분할 Creator는 자기 type의 전략을 만든다', () => {
    const equal = new EqualSplitCreator().createStrategy()
    const custom = new CustomSplitCreator().createStrategy()
    expect(equal).toBeInstanceOf(EqualSplitStrategy)
    expect(equal.type).toBe('equal')
    expect(custom).toBeInstanceOf(CustomSplitStrategy)
    expect(custom.type).toBe('custom')
  })

  it('정산 Creator는 자기 mode의 전략을 만든다', () => {
    expect(new PairwiseSettlementCreator().createStrategy()).toBeInstanceOf(PairwiseSettlementStrategy)
    expect(new ReducedSettlementCreator().createStrategy()).toBeInstanceOf(ReducedSettlementStrategy)
  })

  it('Creator의 type, mode는 만든 전략의 type, mode와 같다', () => {
    for (const creator of DEFAULT_SPLIT_CREATORS) expect(creator.createStrategy().type).toBe(creator.type)
    for (const creator of DEFAULT_SETTLEMENT_CREATORS) expect(creator.createStrategy().mode).toBe(creator.mode)
  })

  it('factory method는 부를 때마다 새 전략 객체를 만든다', () => {
    const creator = new EqualSplitCreator()
    expect(creator.createStrategy()).not.toBe(creator.createStrategy())
  })
})

describe('Factory Method: Creator의 상위 알고리즘은 하위 클래스가 만든 전략으로 동작한다', () => {
  it('분할 Creator의 computeShares: 균등분할과 직접입력분할', () => {
    expect(new EqualSplitCreator().computeShares(10000, ABC)).toEqual({
      ok: true,
      shares: { A: 3334, B: 3333, C: 3333 },
    })
    expect(new CustomSplitCreator().computeShares(10000, ABC, { A: '6000', B: '4000' })).toEqual({
      ok: true,
      shares: { A: 6000, B: 4000, C: 0 },
    })
  })

  it('분할 Creator의 computeShares: 합계가 총액과 다르면 저장 전에 거부한다', () => {
    const result = new CustomSplitCreator().computeShares(10000, ABC, { A: '5000' })
    expect(result.ok).toBe(false)
  })

  it('정산 Creator의 settle: SPEC 예시 1', () => {
    const lunch: SettlementExpense = { amount: 30000, payerId: 'A', shares: splitEqual(30000, ABC), status: 'active' }
    const cafe: SettlementExpense = { amount: 15000, payerId: 'B', shares: splitEqual(15000, ABC), status: 'active' }
    expect(new PairwiseSettlementCreator().settle([lunch, cafe])).toHaveLength(3)
    expect(new ReducedSettlementCreator().settle([lunch, cafe])).toEqual([{ fromUid: 'C', toUid: 'A', amount: 15000 }])
  })
})

describe('Factory Method: 새 방식은 Creator만 추가해서 확장한다 (OCP)', () => {
  // 테스트용 ConcreteProduct: 총액을 참여자 목록 첫 사람에게 모두 배정한다.
  const firstPaysAll: SplitStrategy = {
    type: 'first' as SplitType,
    needsShareInputs: false,
    split: (amount, participantIds) => {
      const shares: Record<string, number> = {}
      participantIds.forEach((uid, i) => {
        shares[uid] = i === 0 ? amount : 0
      })
      return shares
    },
  }

  // 테스트용 ConcreteCreator. DefaultStrategyFactory와 Creator 코드는 고치지 않는다.
  class FirstPaysAllCreator extends SplitStrategyCreator {
    readonly type = 'first' as SplitType
    createStrategy(): SplitStrategy {
      return firstPaysAll
    }
  }

  it('Creator 목록에 넣기만 하면 Factory가 새 방식을 만든다', () => {
    const factory = new DefaultStrategyFactory([...DEFAULT_SPLIT_CREATORS, new FirstPaysAllCreator()])
    expect(factory.splitTypes).toEqual(['equal', 'custom', 'first'])
    expect(factory.createSplit('first' as SplitType)).toBe(firstPaysAll)
    expect(factory.splitCreator('first' as SplitType).computeShares(9000, ABC)).toEqual({
      ok: true,
      shares: { A: 9000, B: 0, C: 0 },
    })
  })

  it('기본 Factory는 추가한 방식을 모르므로 그대로 거부한다', () => {
    const factory = new DefaultStrategyFactory()
    expect(() => factory.createSplit('first' as SplitType)).toThrow(UnknownStrategyError)
  })
})
