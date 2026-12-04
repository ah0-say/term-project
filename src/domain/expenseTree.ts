import type { SettlementExpense, Shares } from './types'

// 지출(잎), 차수, 이벤트(묶음)를 같은 인터페이스로 다룬다. 호출하는 쪽은 잎인지 묶음인지 모른 채 합계를 묻는다.

// [Pattern: Composite] Component: 지출 하나든 차수든 이벤트든 같은 방식으로 합계와 분담액을 답한다.
export interface ExpenseComponent {
  /** status가 active인 지출 금액의 합(원). 취소한 지출은 0. */
  total(): number
  /** 사람별 분담액의 합(원). active 지출만 센다. */
  shares(): Shares
}

// [Pattern: Composite] Leaf: 지출 하나. 취소한 지출은 합계와 분담액에 들어가지 않는다.
export class ExpenseLeaf implements ExpenseComponent {
  private readonly expense: Pick<SettlementExpense, 'amount' | 'shares' | 'status'>

  constructor(expense: Pick<SettlementExpense, 'amount' | 'shares' | 'status'>) {
    this.expense = expense
  }

  total(): number {
    return this.expense.status === 'active' ? this.expense.amount : 0
  }

  shares(): Shares {
    return this.expense.status === 'active' ? { ...this.expense.shares } : {}
  }
}

// [Pattern: Composite] Composite: 자식(지출 또는 다른 묶음)을 가진 묶음. 차수와 이벤트가 이 클래스다.
// 자식이 잎인지 묶음인지 구분하지 않고 같은 메서드를 불러 더한다.
export class ExpenseGroup implements ExpenseComponent {
  private readonly children: readonly ExpenseComponent[]

  constructor(children: readonly ExpenseComponent[]) {
    this.children = children
  }

  total(): number {
    return this.children.reduce((sum, child) => sum + child.total(), 0)
  }

  shares(): Shares {
    const merged: Shares = {}
    for (const child of this.children) {
      for (const [uid, amount] of Object.entries(child.shares())) {
        merged[uid] = (merged[uid] ?? 0) + amount
      }
    }
    return merged
  }
}

/** 차수 하나: 그 차수의 지출들을 잎으로 가진 묶음. */
export function buildRoundTree(round: { expenses: readonly Pick<SettlementExpense, 'amount' | 'shares' | 'status'>[] }): ExpenseGroup {
  return new ExpenseGroup(round.expenses.map((expense) => new ExpenseLeaf(expense)))
}

/** 이벤트 하나: 차수 묶음들을 자식으로 가진 묶음. */
export function buildEventTree(
  rounds: readonly { expenses: readonly Pick<SettlementExpense, 'amount' | 'shares' | 'status'>[] }[],
): ExpenseGroup {
  return new ExpenseGroup(rounds.map(buildRoundTree))
}
