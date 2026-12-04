import { describe, expect, it } from 'vitest'
import {
  AddExpenseCommand,
  CancelExpenseCommand,
  CommandHistory,
  ConfirmTransferCommand,
  isUndoable,
  type Command,
} from './commands'
import type { NewExpense, RoundRepository, TransferRepository } from './repositories'
import type { ExpenseStatus } from './types'

/** Receiver 대역: 지출 상태를 메모리에 두고, 불린 순서를 기록한다. */
function fakeRounds() {
  const status = new Map<string, ExpenseStatus>()
  const calls: string[] = []
  let next = 0
  const repo: RoundRepository = {
    listWithExpenses: async () => [],
    addRound: async () => {},
    addExpense: async (_eid, _rid, input) => {
      const xid = `x${++next}`
      status.set(xid, 'active')
      calls.push(`add ${input.title} → ${xid}`)
      return xid
    },
    cancelExpense: async (_eid, _rid, xid) => {
      status.set(xid, 'cancelled')
      calls.push(`cancel ${xid}`)
    },
    restoreExpense: async (_eid, _rid, xid) => {
      status.set(xid, 'active')
      calls.push(`restore ${xid}`)
    },
  }
  return { repo, status, calls }
}

function fakeTransfers() {
  const confirmed: string[] = []
  const repo: TransferRepository = {
    listByEvent: async () => [],
    watchByEvent: () => () => () => {},
    markSent: async () => {},
    confirm: async (_eid, tid) => {
      confirmed.push(tid)
    },
  }
  return { repo, confirmed }
}

const lunch: NewExpense = {
  title: '점심',
  amount: 30000,
  payerId: 'A',
  splitType: 'equal',
  shares: { A: 10000, B: 10000, C: 10000 },
  createdBy: 'A',
}

describe('ConcreteCommand', () => {
  it('지출 추가의 undo는 execute가 받은 id의 지출을 cancelled로 바꾼다(지우지 않는다)', async () => {
    const { repo, status, calls } = fakeRounds()
    const command = new AddExpenseCommand(repo, 'e1', 'r1', lunch)
    await command.execute()
    await command.undo()
    expect(calls).toEqual(['add 점심 → x1', 'cancel x1'])
    expect(status.get('x1')).toBe('cancelled')
  })

  it('실행하지 않은 지출 추가는 되돌리지 않고 오류를 던진다', async () => {
    const { repo, calls } = fakeRounds()
    await expect(new AddExpenseCommand(repo, 'e1', 'r1', lunch).undo()).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('지출 취소의 undo는 active로 복구한다', async () => {
    const { repo, status } = fakeRounds()
    const xid = await repo.addExpense('e1', 'r1', lunch)
    const command = new CancelExpenseCommand(repo, 'e1', 'r1', xid, '점심')
    await command.execute()
    expect(status.get(xid)).toBe('cancelled')
    await command.undo()
    expect(status.get(xid)).toBe('active')
  })

  it('지출 추가와 취소는 undo가 있고, 송금 확인은 없다', () => {
    const { repo } = fakeRounds()
    expect(isUndoable(new AddExpenseCommand(repo, 'e1', 'r1', lunch))).toBe(true)
    expect(isUndoable(new CancelExpenseCommand(repo, 'e1', 'r1', 'x1', '점심'))).toBe(true)
    expect(isUndoable(new ConfirmTransferCommand(fakeTransfers().repo, 'e1', 't1'))).toBe(false)
  })
})

describe('CommandHistory (Invoker)', () => {
  it('되돌릴 수 있는 Command를 쌓고 마지막 것부터 되돌린다(스택)', async () => {
    const { repo, status, calls } = fakeRounds()
    const history = new CommandHistory()
    expect(history.nextUndoLabel).toBeNull()

    await history.run(new AddExpenseCommand(repo, 'e1', 'r1', lunch))
    await history.run(new AddExpenseCommand(repo, 'e1', 'r1', { ...lunch, title: '커피' }))
    await history.run(new CancelExpenseCommand(repo, 'e1', 'r1', 'x1', '점심'))
    expect(history.nextUndoLabel).toBe("지출 취소 '점심'")

    await history.undo()
    expect(history.nextUndoLabel).toBe("지출 추가 '커피'")
    await history.undo()
    expect(history.nextUndoLabel).toBe("지출 추가 '점심'")
    await history.undo()
    expect(history.nextUndoLabel).toBeNull()

    expect(calls).toEqual([
      'add 점심 → x1',
      'add 커피 → x2',
      'cancel x1',
      'restore x1',
      'cancel x2',
      'cancel x1',
    ])
    expect([...status.values()]).toEqual(['cancelled', 'cancelled'])
  })

  it('송금 확인은 실행하지만 이력에 쌓지 않아, undo는 그 앞의 지출 Command를 되돌린다', async () => {
    const rounds = fakeRounds()
    const transfers = fakeTransfers()
    const history = new CommandHistory()

    await history.run(new AddExpenseCommand(rounds.repo, 'e1', 'r1', lunch))
    await history.run(new ConfirmTransferCommand(transfers.repo, 'e1', 't1'))
    expect(transfers.confirmed).toEqual(['t1'])
    expect(history.nextUndoLabel).toBe("지출 추가 '점심'")

    await history.undo()
    expect(rounds.status.get('x1')).toBe('cancelled')
    expect(transfers.confirmed).toEqual(['t1'])
  })

  it('송금 확인만 실행했으면 되돌릴 것이 없다', async () => {
    const history = new CommandHistory()
    await history.run(new ConfirmTransferCommand(fakeTransfers().repo, 'e1', 't1'))
    expect(history.nextUndoLabel).toBeNull()
    await expect(history.undo()).resolves.toBeUndefined()
  })

  it('실행이 실패하면 이력에 쌓지 않는다', async () => {
    const history = new CommandHistory()
    const failing: Command = { label: '실패', execute: () => Promise.reject(new Error('permission-denied')) }
    const failingUndoable = { ...failing, undo: async () => {} }
    await expect(history.run(failing)).rejects.toThrow()
    await expect(history.run(failingUndoable)).rejects.toThrow()
    expect(history.nextUndoLabel).toBeNull()
  })

  it('되돌리기가 실패하면 이력에 남겨 다시 시도할 수 있다', async () => {
    const { repo, status } = fakeRounds()
    const history = new CommandHistory()
    await history.run(new CancelExpenseCommand(repo, 'e1', 'r1', 'x9', '점심'))

    const restore = repo.restoreExpense
    repo.restoreExpense = () => Promise.reject(new Error('network'))
    await expect(history.undo()).rejects.toThrow('network')
    expect(history.nextUndoLabel).toBe("지출 취소 '점심'")

    repo.restoreExpense = restore
    await history.undo()
    expect(status.get('x9')).toBe('active')
    expect(history.nextUndoLabel).toBeNull()
  })
})
