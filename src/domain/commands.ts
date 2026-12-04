import type { NewExpense, RoundRepository, TransferRepository } from './repositories'

// 사용자 동작(지출 추가, 지출 취소, 송금 확인)을 객체로 만들어 실행하고, 되돌릴 수 있는 것은 이력에 쌓는다(SPEC 6절 Command).

// [Pattern: Command] Command 인터페이스: 실행할 동작 하나. 화면에 보일 이름(label)을 가진다.
export interface Command {
  readonly label: string
  execute(): Promise<void>
}

// [Pattern: Command] 되돌릴 수 있는 Command: execute로 한 일을 undo로 되돌린다.
// 송금 확인처럼 되돌릴 수 없는 동작은 이 인터페이스를 구현하지 않는다.
export interface UndoableCommand extends Command {
  undo(): Promise<void>
}

export function isUndoable(command: Command): command is UndoableCommand {
  return typeof (command as Partial<UndoableCommand>).undo === 'function'
}

// [Pattern: Command] Invoker: Command를 실행하고, 되돌릴 수 있는 것만 이력 스택에 쌓는다.
// 실행이나 되돌리기가 실패하면 스택을 바꾸지 않아 같은 동작을 다시 시도할 수 있다.
export class CommandHistory {
  private readonly stack: UndoableCommand[] = []

  async run(command: Command): Promise<void> {
    await command.execute()
    if (isUndoable(command)) this.stack.push(command)
  }

  /** 마지막으로 실행한 되돌릴 수 있는 Command를 되돌린다. 없으면 아무것도 하지 않는다. */
  async undo(): Promise<void> {
    const last = this.stack.at(-1)
    if (!last) return
    await last.undo()
    this.stack.pop()
  }

  /** 다음 undo가 되돌릴 Command의 이름. 없으면 null. */
  get nextUndoLabel(): string | null {
    return this.stack.at(-1)?.label ?? null
  }
}

// [Pattern: Command] ConcreteCommand: 지출 추가. undo는 만든 지출을 cancelled로 바꾼다(hard delete 없음).
// Receiver는 RoundRepository다.
export class AddExpenseCommand implements UndoableCommand {
  readonly label: string
  private xid: string | null = null
  private readonly rounds: RoundRepository
  private readonly eid: string
  private readonly rid: string
  private readonly input: NewExpense

  constructor(rounds: RoundRepository, eid: string, rid: string, input: NewExpense) {
    this.rounds = rounds
    this.eid = eid
    this.rid = rid
    this.input = input
    this.label = `지출 추가 '${input.title}'`
  }

  async execute(): Promise<void> {
    this.xid = await this.rounds.addExpense(this.eid, this.rid, this.input)
  }

  async undo(): Promise<void> {
    if (this.xid === null) throw new Error('실행하지 않은 지출 추가는 되돌릴 수 없습니다.')
    await this.rounds.cancelExpense(this.eid, this.rid, this.xid)
  }
}

// [Pattern: Command] ConcreteCommand: 지출 취소. undo는 cancelled에서 active로 복구한다(SPEC 4절, 이벤트가 open일 때만).
export class CancelExpenseCommand implements UndoableCommand {
  readonly label: string
  private readonly rounds: RoundRepository
  private readonly eid: string
  private readonly rid: string
  private readonly xid: string

  constructor(rounds: RoundRepository, eid: string, rid: string, xid: string, title: string) {
    this.rounds = rounds
    this.eid = eid
    this.rid = rid
    this.xid = xid
    this.label = `지출 취소 '${title}'`
  }

  execute(): Promise<void> {
    return this.rounds.cancelExpense(this.eid, this.rid, this.xid)
  }

  undo(): Promise<void> {
    return this.rounds.restoreExpense(this.eid, this.rid, this.xid)
  }
}

// [Pattern: Command] ConcreteCommand: 송금 확인. 송금 상태는 되돌리지 않으므로(SPEC 4절) undo가 없고 이력에 쌓이지 않는다.
// Receiver는 TransferRepository다.
export class ConfirmTransferCommand implements Command {
  readonly label = '송금 확인'
  private readonly transfers: TransferRepository
  private readonly eid: string
  private readonly tid: string

  constructor(transfers: TransferRepository, eid: string, tid: string) {
    this.transfers = transfers
    this.eid = eid
    this.tid = tid
  }

  execute(): Promise<void> {
    return this.transfers.confirm(this.eid, this.tid)
  }
}
