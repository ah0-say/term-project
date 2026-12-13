import { describe, expect, it } from 'vitest'
import { splitEqual } from './split'
import {
  CustomSplitStrategy,
  EqualSplitStrategy,
  PairwiseSettlementStrategy,
  ReducedSettlementStrategy,
} from './strategies'
import {
  CustomSplitCreator,
  DEFAULT_SETTLEMENT_CREATORS,
  DEFAULT_SPLIT_CREATORS,
  EqualSplitCreator,
  PairwiseSettlementCreator,
  ReducedSettlementCreator,
} from './strategyFactory'
import type { SettlementExpense } from './types'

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
