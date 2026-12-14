import { describe, expect, it } from 'vitest'
import type { EventRepository, MemberRepository, RoundRepository, RoundWithExpenses } from '../domain/repositories'
import type { SettlementPlan } from '../domain/startSettlementPlan'
import { planSettlement } from '../domain/startSettlementPlan'
import { pairwiseSettlement, reducedSettlement } from '../domain/strategies'
import { strategyFactory, UnknownStrategyError, type StrategyFactory } from '../domain/strategyFactory'
import type { ExpenseInfo, SettlementMode } from '../domain/types'
import {
  MAX_TRANSFERS,
  NO_ACTIVE_EXPENSE,
  NOT_ENOUGH_MEMBERS,
  SettlementInputError,
  SettlementService,
} from './settlementService'

function expense(id: string, amount: number, payerId: string, shares: Record<string, number>, status: ExpenseInfo['status'] = 'active'): ExpenseInfo {
  return { id, title: id, amount, payerId, splitType: 'equal', shares, status, createdBy: payerId }
}

/** SPEC 3절 테스트 예시 1: 1차 점심(A 30000), 2차 카페(B 15000). */
const example1: RoundWithExpenses[] = [
  {
    id: 'r1', title: '1차 점심', order: 1, participantIds: ['A', 'B', 'C'],
    expenses: [expense('x1', 30000, 'A', { A: 10000, B: 10000, C: 10000 })],
  },
  {
    id: 'r2', title: '2차 카페', order: 2, participantIds: ['A', 'B', 'C'],
    expenses: [expense('x2', 15000, 'B', { A: 5000, B: 5000, C: 5000 })],
  },
]

/** 하위 객체 대역. 불린 순서를 calls에 기록하고, 저장된 계획을 saved에 둔다. */
function subsystems(rounds: RoundWithExpenses[], memberIds: string[] = ['A', 'B', 'C']) {
  const calls: string[] = []
  const memberRepo: MemberRepository = {
    listByEvent: async () => memberIds.map((uid) => ({ uid, displayName: uid, role: uid === 'A' ? 'owner' : 'member' })),
    isMember: async () => true,
    join: async () => {},
  }
  const saved: SettlementPlan[] = []
  const roundRepo: RoundRepository = {
    listWithExpenses: async (eid) => {
      calls.push(`rounds.listWithExpenses ${eid}`)
      return rounds
    },
    addRound: async () => {},
    addExpense: async () => '',
    cancelExpense: async () => {},
    restoreExpense: async () => {},
  }
  const eventRepo: EventRepository = {
    findById: async () => null,
    watchById: () => () => () => {},
    findByMember: async () => [],
    createWithOwner: async () => '',
    startSettlement: async (eid, plan) => {
      calls.push(`events.startSettlement ${eid}`)
      saved.push(plan)
    },
  }
  const strategies: StrategyFactory = {
    splitTypes: strategyFactory.splitTypes,
    settlementModes: strategyFactory.settlementModes,
    createSplit: (type) => strategyFactory.createSplit(type),
    createSettlement: (mode) => {
      calls.push(`strategies.createSettlement ${mode}`)
      return strategyFactory.createSettlement(mode)
    },
  }
  const service = new SettlementService({ rounds: roundRepo, members: memberRepo, events: eventRepo, strategies })
  return { service, calls, saved, eventRepo, roundRepo }
}

const asText = (plan: SettlementPlan) => plan.transfers.map((t) => `${t.fromUid}→${t.toUid} ${t.amount}`)

describe('SettlementService (Facade)', () => {
  it('startSettlement 한 번으로 지출 읽기 → 전략 생성 → 저장을 이 순서로 부른다', async () => {
    const { service, calls, saved } = subsystems(example1)
    await service.startSettlement('e1', 'pairwise')
    expect(calls).toEqual([
      'rounds.listWithExpenses e1',
      'strategies.createSettlement pairwise',
      'events.startSettlement e1',
    ])
    expect(asText(saved[0])).toEqual(['B→A 5000', 'C→A 10000', 'C→B 5000'])
    expect(saved[0]).toMatchObject({ settlementMode: 'pairwise', status: 'settling', pendingCount: 3 })
  })

  it.each<[SettlementMode, typeof pairwiseSettlement]>([
    ['pairwise', pairwiseSettlement],
    ['reduced', reducedSettlement],
  ])('%s: 저장하는 계획이 변경 전 화면이 직접 계산하던 계획과 같다', async (mode, strategy) => {
    const { service, saved } = subsystems(example1)
    await service.startSettlement('e1', mode)
    const before = planSettlement(example1.flatMap((r) => r.expenses), strategy)
    expect(saved).toEqual([before])
  })

  it('settlementModes는 전략 Factory의 목록을 그대로 보여 준다', () => {
    expect(subsystems([]).service.settlementModes).toEqual(strategyFactory.settlementModes)
  })

  it('startBlocker: 멤버 1명이면 멤버 안내, active 지출이 없으면 지출 안내, 둘 다 갖추면 null', () => {
    const { service } = subsystems([])
    const cancelledOnly = [{ ...example1[0], expenses: [expense('x1', 30000, 'A', { A: 30000 }, 'cancelled')] }]
    expect(service.startBlocker(example1, 1)).toBe(NOT_ENOUGH_MEMBERS)
    expect(service.startBlocker([], 3)).toBe(NO_ACTIVE_EXPENSE)
    expect(service.startBlocker(cancelledOnly, 3)).toBe(NO_ACTIVE_EXPENSE)
    expect(service.startBlocker(example1, 2)).toBeNull()
  })

  it.each<[string, RoundWithExpenses[], string[], string]>([
    ['차수가 없음', [], ['A', 'B', 'C'], NO_ACTIVE_EXPENSE],
    ['취소한 지출만 있음', [{ ...example1[0], expenses: [expense('x1', 30000, 'A', { A: 30000 }, 'cancelled')] }], ['A', 'B', 'C'], NO_ACTIVE_EXPENSE],
    ['멤버가 방장 1명', example1, ['A'], NOT_ENOUGH_MEMBERS],
  ])('화면을 거치지 않고 불러도 %s이면 SettlementInputError, 저장하지 않는다', async (_, rounds, memberIds, message) => {
    const { service, saved } = subsystems(rounds, memberIds)
    await expect(service.startSettlement('e1', 'pairwise')).rejects.toThrow(new SettlementInputError(message))
    expect(saved).toEqual([])
  })

  it('active 지출이 있어도 송금이 0건이면 settled 계획을 저장한다', async () => {
    // A가 자기 몫만 결제 → 채무 없음.
    const rounds = [{ ...example1[0], expenses: [expense('x1', 10000, 'A', { A: 10000 })] }]
    const { service, saved } = subsystems(rounds)
    await service.startSettlement('e1', 'pairwise')
    expect(saved).toEqual([{ settlementMode: 'pairwise', transfers: [], status: 'settled', pendingCount: 0 }])
  })

  it('분담 합계가 총액과 다른 active 지출이 있으면 SettlementInputError, 저장하지 않는다', async () => {
    const rounds = [{ ...example1[0], expenses: [expense('x1', 30000, 'A', { A: 10000, B: 10000 })] }]
    const { service, calls } = subsystems(rounds)
    await expect(service.startSettlement('e1', 'pairwise')).rejects.toThrow(
      new SettlementInputError('분담 합계가 총액과 다른 지출이 있어 정산을 시작할 수 없습니다.'),
    )
    expect(calls).toEqual(['rounds.listWithExpenses e1'])
  })

  it('취소한 지출은 분담 합계가 달라도 거절하지 않는다(정산에서 빠진다)', async () => {
    const rounds = [{
      ...example1[0],
      expenses: [expense('x1', 30000, 'A', { A: 1 }, 'cancelled'), expense('x2', 10000, 'A', { A: 10000 })],
    }]
    const { service, saved } = subsystems(rounds)
    await service.startSettlement('e1', 'pairwise')
    expect(saved[0].transfers).toEqual([])
  })

  it('정수가 아니거나 음수인 금액이 있으면 SettlementInputError, 저장하지 않는다', async () => {
    for (const bad of [expense('x1', 1.5, 'A', { A: 1.5 }), expense('x1', 10, 'A', { A: 20, B: -10 })]) {
      const { service, saved } = subsystems([{ ...example1[0], expenses: [bad] }])
      await expect(service.startSettlement('e1', 'pairwise')).rejects.toThrow(
        '금액 형식이 올바르지 않은 지출이 있어 정산을 시작할 수 없습니다.',
      )
      expect(saved).toEqual([])
    }
  })

  it(`송금이 ${MAX_TRANSFERS}건을 넘으면 SettlementInputError, 저장하지 않는다`, async () => {
    // A가 결제하고 나머지 401명이 1원씩 → 쌍별 정산 401건.
    const ids = ['A', ...Array.from({ length: MAX_TRANSFERS + 1 }, (_, i) => `u${String(i).padStart(3, '0')}`)]
    const shares = Object.fromEntries(ids.map((u) => [u, 1]))
    const { service, saved } = subsystems([{ ...example1[0], participantIds: ids, expenses: [expense('x1', ids.length, 'A', shares)] }])
    await expect(service.startSettlement('e1', 'pairwise')).rejects.toThrow(
      new SettlementInputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.'),
    )
    expect(saved).toEqual([])
  })

  it('저장소 오류는 감싸지 않고 그대로 던진다(화면이 permission-denied 문구를 고른다)', async () => {
    const { service, eventRepo } = subsystems(example1)
    const denied = Object.assign(new Error('denied'), { code: 'permission-denied' })
    eventRepo.startSettlement = () => Promise.reject(denied)
    await expect(service.startSettlement('e1', 'pairwise')).rejects.toBe(denied)
  })

  it('모르는 정산 방식이면 Factory 오류를 그대로 던지고 저장하지 않는다', async () => {
    const { service, saved } = subsystems(example1)
    await expect(service.startSettlement('e1', 'bogus' as SettlementMode)).rejects.toBeInstanceOf(UnknownStrategyError)
    expect(saved).toEqual([])
  })
})
