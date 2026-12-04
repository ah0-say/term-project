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
