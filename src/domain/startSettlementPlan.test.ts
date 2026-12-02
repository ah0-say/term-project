import { describe, expect, it } from 'vitest'
import { splitEqual } from './split'
import { planSettlement } from './startSettlementPlan'
import { pairwiseSettlement, reducedSettlement, type SettlementStrategy } from './strategies'
import type { SettlementExpense } from './types'

function expense(
  amount: number,
  payerId: string,
  participantIds: string[],
  status: SettlementExpense['status'] = 'active',
): SettlementExpense {
  return { amount, payerId, shares: splitEqual(amount, participantIds), status }
}

const lunch = expense(30000, 'A', ['A', 'B', 'C']) // 1차 점심
const cafe = expense(15000, 'B', ['A', 'B', 'C']) // 2차 카페
const third = expense(20000, 'A', ['A', 'B']) // 3차 A,B만

describe('정산 시작 서비스: SPEC 테스트 예시 1', () => {
  const expenses = [lunch, cafe]

  it('쌍별 상계는 3건, settling, pendingCount 3', () => {
    expect(planSettlement(expenses, pairwiseSettlement)).toEqual({
      settlementMode: 'pairwise',
      status: 'settling',
      pendingCount: 3,
      transfers: [
        { fromUid: 'B', toUid: 'A', amount: 5000 },
        { fromUid: 'C', toUid: 'A', amount: 10000 },
        { fromUid: 'C', toUid: 'B', amount: 5000 },
      ],
    })
  })

  it('횟수 줄이기는 C→A 15000 한 건, pendingCount 1', () => {
    expect(planSettlement(expenses, reducedSettlement)).toEqual({
      settlementMode: 'reduced',
      status: 'settling',
      pendingCount: 1,
      transfers: [{ fromUid: 'C', toUid: 'A', amount: 15000 }],
    })
  })
})

describe('정산 시작 서비스: SPEC 테스트 예시 2', () => {
  const expenses = [lunch, cafe, third]

  it('쌍별 상계: B→A 15000, C→A 10000, C→B 5000', () => {
    const plan = planSettlement(expenses, pairwiseSettlement)
    expect(plan.transfers).toEqual([
      { fromUid: 'B', toUid: 'A', amount: 15000 },
      { fromUid: 'C', toUid: 'A', amount: 10000 },
      { fromUid: 'C', toUid: 'B', amount: 5000 },
    ])
    expect(plan.pendingCount).toBe(3)
  })

  it('횟수 줄이기: B→A 10000, C→A 15000', () => {
    const plan = planSettlement(expenses, reducedSettlement)
    expect(plan.transfers).toEqual([
      { fromUid: 'B', toUid: 'A', amount: 10000 },
      { fromUid: 'C', toUid: 'A', amount: 15000 },
    ])
    expect(plan.pendingCount).toBe(2)
  })
})

describe('정산 시작 서비스: 공통', () => {
  it('취소된 지출은 제외한다', () => {
    const plan = planSettlement([lunch, cafe, { ...third, status: 'cancelled' }], pairwiseSettlement)
    expect(plan.transfers).toEqual(planSettlement([lunch, cafe], pairwiseSettlement).transfers)
  })

  it('송금이 0건이면 바로 settled, pendingCount 0', () => {
    expect(planSettlement([{ ...lunch, status: 'cancelled' }], pairwiseSettlement)).toEqual({
      settlementMode: 'pairwise',
      status: 'settled',
      pendingCount: 0,
      transfers: [],
    })
  })

  it('알 수 없는 정산 방식은 거부한다', () => {
    expect(() => planSettlement([lunch], { mode: 'greedy' } as unknown as SettlementStrategy)).toThrow()
  })
})
