import { describe, expect, it } from 'vitest'
import { buildEventTree, buildRoundTree, ExpenseGroup, ExpenseLeaf, type ExpenseComponent } from './expenseTree'
import { splitEqual } from './split'
import type { SettlementExpense } from './types'

function expense(
  amount: number,
  payerId: string,
  ids: string[],
  status: SettlementExpense['status'] = 'active',
): SettlementExpense {
  return { amount, payerId, shares: splitEqual(amount, ids), status }
}

// SPEC 테스트 예시 2: 1차 점심 A,B,C 30000 / 2차 카페 A,B,C 15000 / 3차 A,B 20000
const lunch = expense(30000, 'A', ['A', 'B', 'C'])
const cafe = expense(15000, 'B', ['A', 'B', 'C'])
const third = expense(20000, 'A', ['A', 'B'])
const cancelled = expense(99000, 'C', ['A', 'B', 'C'], 'cancelled')
const rounds = [{ expenses: [lunch] }, { expenses: [cafe, cancelled] }, { expenses: [third] }]

// ---- 리팩터링 전 RoundsSection의 합계 계산을 그대로 옮긴 것(비교 기준) ----
type BaselineRound = { expenses: SettlementExpense[] }
const activeTotal = (round: BaselineRound) =>
  round.expenses.filter((x) => x.status === 'active').reduce((sum, x) => sum + x.amount, 0)
const eventTotal = (list: BaselineRound[]) => list.reduce((sum, r) => sum + activeTotal(r), 0)

describe('잎(ExpenseLeaf)', () => {
  it('active 지출은 금액과 분담액을, 취소한 지출은 0과 빈 분담액을 돌려준다', () => {
    expect(new ExpenseLeaf(lunch).total()).toBe(30000)
    expect(new ExpenseLeaf(lunch).shares()).toEqual({ A: 10000, B: 10000, C: 10000 })
    expect(new ExpenseLeaf(cancelled).total()).toBe(0)
    expect(new ExpenseLeaf(cancelled).shares()).toEqual({})
  })

  it('돌려준 분담액을 고쳐도 원래 지출은 바뀌지 않는다', () => {
    new ExpenseLeaf(lunch).shares().A = 0
    expect(lunch.shares.A).toBe(10000)
  })
})

describe('묶음(ExpenseGroup)', () => {
  it('차수 합계와 이벤트 합계가 리팩터링 전 화면 계산과 같다', () => {
    for (const r of rounds) expect(buildRoundTree(r).total()).toBe(activeTotal(r))
    expect(buildEventTree(rounds).total()).toBe(eventTotal(rounds))
    expect(buildEventTree(rounds).total()).toBe(65000)
  })

  it('사람별 분담액을 모든 단계에서 더한다 (SPEC 예시 2)', () => {
    expect(buildRoundTree(rounds[1]).shares()).toEqual({ A: 5000, B: 5000, C: 5000 })
    expect(buildEventTree(rounds).shares()).toEqual({ A: 25000, B: 25000, C: 15000 })
  })

  it('분담액 합계는 합계와 같다 (분할이 올바른 지출만 있을 때)', () => {
    const tree = buildEventTree(rounds)
    const sum = Object.values(tree.shares()).reduce((a, b) => a + b, 0)
    expect(sum).toBe(tree.total())
  })

  it('비어 있는 묶음은 0과 빈 분담액', () => {
    expect(new ExpenseGroup([]).total()).toBe(0)
    expect(buildEventTree([]).shares()).toEqual({})
    expect(buildRoundTree({ expenses: [] }).total()).toBe(0)
  })
})

describe('잎과 묶음을 같은 방식으로 다룬다', () => {
  // 잎인지 묶음인지 모르는 코드
  const describeTotal = (node: ExpenseComponent) => `${node.total()}원 / ${Object.keys(node.shares()).length}명`

  it('같은 함수가 지출, 차수, 이벤트에 모두 쓰인다', () => {
    const nodes: ExpenseComponent[] = [new ExpenseLeaf(third), buildRoundTree(rounds[0]), buildEventTree(rounds)]
    expect(nodes.map(describeTotal)).toEqual(['20000원 / 2명', '30000원 / 3명', '65000원 / 3명'])
  })

  it('묶음의 자식으로 잎과 묶음을 섞어 넣어도 같은 결과', () => {
    const mixed = new ExpenseGroup([new ExpenseLeaf(lunch), buildRoundTree(rounds[1]), new ExpenseLeaf(third)])
    expect(mixed.total()).toBe(buildEventTree(rounds).total())
    expect(mixed.shares()).toEqual(buildEventTree(rounds).shares())
  })

  it('묶음 안에 묶음을 더 깊게 넣어도 합계가 같다', () => {
    const deep = new ExpenseGroup([new ExpenseGroup([new ExpenseGroup([buildEventTree(rounds)])])])
    expect(deep.total()).toBe(65000)
    expect(deep.shares()).toEqual({ A: 25000, B: 25000, C: 15000 })
  })

  it('자식 묶음은 자기 자식에게 같은 메서드를 다시 부른다', () => {
    const calls: string[] = []
    const spy = (name: string, inner: ExpenseComponent): ExpenseComponent => ({
      total: () => (calls.push(name), inner.total()),
      shares: () => inner.shares(),
    })
    const tree = new ExpenseGroup([spy('round1', new ExpenseGroup([spy('x1', new ExpenseLeaf(lunch))])), spy('x2', new ExpenseLeaf(third))])
    expect(tree.total()).toBe(50000)
    expect(calls).toEqual(['round1', 'x1', 'x2'])
  })
})
