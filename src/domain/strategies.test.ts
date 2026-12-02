import { describe, expect, it, vi } from 'vitest'
import { settlePairwise, settleReduced } from './settlement'
import { splitEqual, validateExpenseShares } from './split'
import { planSettlement } from './startSettlementPlan'
import {
  computeShares,
  customSplit,
  equalSplit,
  pairwiseSettlement,
  reducedSettlement,
  SETTLEMENT_STRATEGIES,
  SPLIT_STRATEGIES,
  type SettlementStrategy,
  type SplitStrategy,
} from './strategies'
import type { SettlementExpense, Shares, SplitType } from './types'

/** 리팩터링 전 RoundsSection.handleAddExpense의 분할과 검사 코드를 그대로 옮긴 것(비교 기준). */
function baselineShares(
  expSplitType: SplitType,
  amount: number,
  participantIds: string[],
  expCustom: Record<string, string>,
): { ok: true; shares: Shares } | { ok: false; reason: string } {
  let shares: Shares
  try {
    if (expSplitType === 'equal') {
      shares = splitEqual(amount, participantIds)
    } else {
      shares = {}
      for (const uid of participantIds) {
        const raw = (expCustom[uid] ?? '').trim()
        shares[uid] = raw === '' ? 0 : Number(raw)
      }
    }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : '분담액을 계산하지 못했습니다.' }
  }
  const check = validateExpenseShares(amount, shares, participantIds)
  return check.ok ? { ok: true, shares } : check
}

const ABC = ['A', 'B', 'C']

const lunch: SettlementExpense = { amount: 30000, payerId: 'A', shares: splitEqual(30000, ABC), status: 'active' }
const cafe: SettlementExpense = { amount: 15000, payerId: 'B', shares: splitEqual(15000, ABC), status: 'active' }

describe('분할 전략', () => {
  it('화면에서 고를 수 있는 분할 전략은 균등, 직접입력 순이고 type이 겹치지 않는다', () => {
    expect(SPLIT_STRATEGIES.map((s) => s.type)).toEqual(['equal', 'custom'])
    expect(SPLIT_STRATEGIES[0]).toBe(equalSplit)
  })

  it('균등분할 전략은 splitEqual과 같은 결과를 낸다 (나머지는 앞사람부터)', () => {
    expect(equalSplit.split(10000, ABC, {})).toEqual({ A: 3334, B: 3333, C: 3333 })
    expect(equalSplit.split(10, ['C', 'A', 'B', 'D'], {})).toEqual(splitEqual(10, ['C', 'A', 'B', 'D']))
    expect(equalSplit.needsShareInputs).toBe(false)
  })

  it('직접입력 전략은 입력칸 원문을 분담액으로 바꾸고, 빈 칸은 0원으로 본다', () => {
    expect(customSplit.split(10000, ABC, { A: ' 6000 ', B: '4000' })).toEqual({ A: 6000, B: 4000, C: 0 })
    expect(customSplit.needsShareInputs).toBe(true)
  })

  it('computeShares(Context)는 리팩터링 전 화면 코드와 같은 결과와 같은 오류 문구를 낸다', () => {
    const cases: [SplitType, number, string[], Record<string, string>][] = [
      ['equal', 10000, ABC, {}],
      ['equal', 1, ABC, {}],
      ['equal', 1000, [], {}], // 참여자 없음
      ['equal', 1000, ['A', 'A'], {}], // 참여자 중복
      ['custom', 10000, ABC, { A: '5000', B: '3000', C: '2000' }],
      ['custom', 10000, ABC, { A: '5000', B: '3000' }], // 합계 부족
      ['custom', 10000, ABC, { A: '5000.5', B: '4999.5' }], // 소수
      ['custom', 10000, ABC, { A: '11000', B: '-1000' }], // 음수
      ['custom', 10000, ABC, { A: 'abc', B: '10000' }], // 숫자 아님
    ]
    for (const [type, amount, ids, inputs] of cases) {
      const strategy = SPLIT_STRATEGIES.find((s) => s.type === type)!
      expect(computeShares(strategy, amount, ids, inputs)).toEqual(baselineShares(type, amount, ids, inputs))
    }
  })

  it('computeShares는 받은 전략의 split을 한 번 호출하고 결과를 검사한다', () => {
    const strategy = { ...equalSplit, split: vi.fn(() => ({ A: 500, B: 500 })) }
    expect(computeShares(strategy, 1000, ['A', 'B'], { A: 'x' })).toEqual({ ok: true, shares: { A: 500, B: 500 } })
    expect(strategy.split).toHaveBeenCalledTimes(1)
    expect(strategy.split).toHaveBeenCalledWith(1000, ['A', 'B'], { A: 'x' })
  })

  it('새 분할 전략을 추가해도 Context는 그대로 쓴다 (결제자 혼자 부담)', () => {
    const payerOnly: SplitStrategy = {
      type: 'custom',
      needsShareInputs: false,
      split: (amount, ids) => Object.fromEntries(ids.map((uid, i) => [uid, i === 0 ? amount : 0])),
    }
    expect(computeShares(payerOnly, 9000, ABC)).toEqual({ ok: true, shares: { A: 9000, B: 0, C: 0 } })
  })
})

describe('정산 전략', () => {
  it('화면에서 고를 수 있는 정산 전략은 쌍별, 횟수 줄이기 순이고 mode가 겹치지 않는다', () => {
    expect(SETTLEMENT_STRATEGIES.map((s) => s.mode)).toEqual(['pairwise', 'reduced'])
    expect(SETTLEMENT_STRATEGIES[0]).toBe(pairwiseSettlement)
  })

  it('각 정산 전략은 기존 계산 함수와 같은 결과를 낸다', () => {
    const expenses = [lunch, cafe, { ...cafe, status: 'cancelled' as const }]
    expect(pairwiseSettlement.settle(expenses)).toEqual(settlePairwise(expenses))
    expect(reducedSettlement.settle(expenses)).toEqual(settleReduced(expenses))
  })

  it('같은 지출에 전략 객체만 바꿔 끼우면 Context(planSettlement)의 결과가 바뀐다 (SPEC 예시 1)', () => {
    const expenses = [lunch, cafe]
    const results = SETTLEMENT_STRATEGIES.map((strategy) => planSettlement(expenses, strategy))

    expect(results[0]).toMatchObject({ settlementMode: 'pairwise', status: 'settling', pendingCount: 3 })
    expect(results[0].transfers).toEqual([
      { fromUid: 'B', toUid: 'A', amount: 5000 },
      { fromUid: 'C', toUid: 'A', amount: 10000 },
      { fromUid: 'C', toUid: 'B', amount: 5000 },
    ])
    expect(results[1]).toMatchObject({ settlementMode: 'reduced', status: 'settling', pendingCount: 1 })
    expect(results[1].transfers).toEqual([{ fromUid: 'C', toUid: 'A', amount: 15000 }])
  })

  it('새 정산 전략을 추가해도 Context는 그대로 쓴다 (전략의 결과로 pendingCount를 정한다)', () => {
    const fixed: SettlementStrategy = {
      mode: 'reduced',
      settle: vi.fn(() => [{ fromUid: 'Z', toUid: 'Y', amount: 1 }]),
    }
    expect(planSettlement([lunch], fixed)).toEqual({
      settlementMode: 'reduced',
      status: 'settling',
      pendingCount: 1,
      transfers: [{ fromUid: 'Z', toUid: 'Y', amount: 1 }],
    })
    expect(fixed.settle).toHaveBeenCalledWith([lunch])
  })

  it('전략이 아닌 값(저장된 문자열 등)을 넘기면 Context가 거부한다', () => {
    expect(() => planSettlement([lunch], 'pairwise' as unknown as SettlementStrategy)).toThrow('알 수 없는 정산 방식')
  })
})
