import type { EventProgress, EventStatus, TransferStatus } from './types'

// 상태마다 "무엇을 할 수 있는가"와 "다음에 어디로 갈 수 있는가"를 상태 객체가 답한다(SPEC 4절).
// 화면과 저장소는 status 문자열을 직접 비교하지 않고 상태 객체에 묻는다.

// [Pattern: State] State 인터페이스: 이벤트 상태(open, settling, settled)
export interface EventState {
  readonly status: EventStatus
  /** 차수와 지출을 추가, 수정, 취소하고 초대 링크로 가입받을 수 있는지. */
  readonly isEditable: boolean
  /** 정산을 시작할 수 있는지(방장인지는 화면과 Rules가 따로 확인한다). */
  readonly canStartSettlement: boolean
  /** 송금 목록을 보여 주는지. */
  readonly showsTransfers: boolean
  /** 송금 완료, 받았어요 표시를 받는지. */
  readonly acceptsTransferUpdates: boolean
  /** 완료 보관함에 들어가는 읽기 전용 이벤트인지. */
  readonly isArchived: boolean
  /** SPEC 4절의 한 단계 전이만 허용한다. 되돌리기와 제자리는 false. */
  canTransitionTo(next: EventStatus): boolean
  /** 정산 시작 뒤 상태. 이 상태에서 시작할 수 없으면 예외. */
  startSettlement(transferCount: number): EventProgress
  /** 송금 1건 확인 뒤 상태. 이 상태에서 확인할 수 없으면 예외. */
  confirmTransfer(pendingCount: number): EventProgress
}

// [Pattern: State] State 인터페이스: 송금 상태(pending, sent, confirmed)
export interface TransferState {
  readonly status: TransferStatus
  /** 보내는 사람이 "송금 완료"를 표시할 수 있는지. */
  readonly canMarkSent: boolean
  /** 받는 사람이 "받았어요"를 표시할 수 있는지. */
  readonly canConfirm: boolean
  /** SPEC 4절의 한 단계 전이만 허용한다. 되돌리기와 제자리는 false. */
  canTransitionTo(next: TransferStatus): boolean
}

const NOT_OPEN = '진행 중(open)인 이벤트만 정산을 시작할 수 있습니다.'
const NOT_SETTLING = '정산 중(settling)인 이벤트에서만 송금을 확인할 수 있습니다.'

/** 상태 값이 아니면(저장된 문서의 잘못된 값 등) 던진다. */
export class UnknownStateError extends Error {}

// ---------- 이벤트 상태 ----------

// [Pattern: State] ConcreteState: open. 차수와 지출을 고치고, 정산을 시작할 수 있다.
export class OpenEventState implements EventState {
  readonly status = 'open'
  readonly isEditable = true
  readonly canStartSettlement = true
  readonly showsTransfers = false
  readonly acceptsTransferUpdates = false
  readonly isArchived = false

  canTransitionTo(next: EventStatus): boolean {
    return next === 'settling'
  }

  /** 송금이 0건이면 확인할 것이 없으므로 같은 batch에서 바로 settled가 된다(SPEC 4절). */
  startSettlement(transferCount: number): EventProgress {
    if (!Number.isSafeInteger(transferCount) || transferCount < 0) {
      throw new Error('송금 건수는 0 이상의 정수여야 합니다.')
    }
    if (transferCount === 0) {
      return { status: 'settled', pendingCount: 0 }
    }
    return { status: 'settling', pendingCount: transferCount }
  }

  confirmTransfer(): EventProgress {
    throw new Error(NOT_SETTLING)
  }
}

// [Pattern: State] ConcreteState: settling. 차수와 지출은 잠기고, 송금 확인을 받는다.
export class SettlingEventState implements EventState {
  readonly status = 'settling'
  readonly isEditable = false
  readonly canStartSettlement = false
  readonly showsTransfers = true
  readonly acceptsTransferUpdates = true
  readonly isArchived = false

  canTransitionTo(next: EventStatus): boolean {
    return next === 'settled'
  }

  startSettlement(): EventProgress {
    throw new Error(NOT_OPEN)
  }

  /** pendingCount를 1 줄이고, 0이 되면 settled로 간다. */
  confirmTransfer(pendingCount: number): EventProgress {
    if (!Number.isSafeInteger(pendingCount) || pendingCount < 1) {
      throw new Error('확인할 송금이 남아 있지 않습니다.')
    }
    const next = pendingCount - 1
    return { status: next === 0 ? 'settled' : 'settling', pendingCount: next }
  }
}

// [Pattern: State] ConcreteState: settled. 마지막 상태라 읽기 전용이고 어디로도 가지 않는다.
export class SettledEventState implements EventState {
  readonly status = 'settled'
  readonly isEditable = false
  readonly canStartSettlement = false
  readonly showsTransfers = true
  readonly acceptsTransferUpdates = false
  readonly isArchived = true

  canTransitionTo(): boolean {
    return false
  }

  startSettlement(): EventProgress {
    throw new Error(NOT_OPEN)
  }

  confirmTransfer(): EventProgress {
    throw new Error(NOT_SETTLING)
  }
}

// ---------- 송금 상태 ----------

// [Pattern: State] ConcreteState: pending. 보내는 사람만 sent로 바꿀 수 있다.
export class PendingTransferState implements TransferState {
  readonly status = 'pending'
  readonly canMarkSent = true
  readonly canConfirm = false

  canTransitionTo(next: TransferStatus): boolean {
    return next === 'sent'
  }
}

// [Pattern: State] ConcreteState: sent. 받는 사람만 confirmed로 바꿀 수 있다.
export class SentTransferState implements TransferState {
  readonly status = 'sent'
  readonly canMarkSent = false
  readonly canConfirm = true

  canTransitionTo(next: TransferStatus): boolean {
    return next === 'confirmed'
  }
}

// [Pattern: State] ConcreteState: confirmed. 마지막 상태.
export class ConfirmedTransferState implements TransferState {
  readonly status = 'confirmed'
  readonly canMarkSent = false
  readonly canConfirm = false

  canTransitionTo(): boolean {
    return false
  }
}

// 상태 객체는 내부 값이 없으므로 상태마다 하나씩만 두고 함께 쓴다.
const EVENT_STATES: Readonly<Record<EventStatus, EventState>> = {
  open: new OpenEventState(),
  settling: new SettlingEventState(),
  settled: new SettledEventState(),
}

const TRANSFER_STATES: Readonly<Record<TransferStatus, TransferState>> = {
  pending: new PendingTransferState(),
  sent: new SentTransferState(),
  confirmed: new ConfirmedTransferState(),
}

/** status 값에 해당하는 이벤트 상태 객체. 모르는 값이면 UnknownStateError. */
export function eventStateOf(status: EventStatus): EventState {
  const state = Object.hasOwn(EVENT_STATES, status) ? EVENT_STATES[status] : undefined
  if (!state) throw new UnknownStateError(`알 수 없는 이벤트 상태입니다: ${String(status)}`)
  return state
}

/** status 값에 해당하는 송금 상태 객체. 모르는 값이면 UnknownStateError. */
export function transferStateOf(status: TransferStatus): TransferState {
  const state = Object.hasOwn(TRANSFER_STATES, status) ? TRANSFER_STATES[status] : undefined
  if (!state) throw new UnknownStateError(`알 수 없는 송금 상태입니다: ${String(status)}`)
  return state
}
