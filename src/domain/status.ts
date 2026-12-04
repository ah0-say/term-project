import { eventStateOf, transferStateOf, UnknownStateError } from './states'
import type { EventProgress, EventStatus, TransferStatus } from './types'

// [Pattern: State] Context: 이벤트(status, pendingCount)와 송금(status)의 현재 상태 객체에 판단을 맡긴다.
// 함수 이름과 인자는 리팩터링 전과 같다. 전이 규칙과 상태별 동작은 src/domain/states.ts의 상태 클래스에 있다.

/** 이벤트는 open→settling→settled 순서로 한 단계씩만 이동한다. 되돌리기와 제자리는 거부. */
export function canTransitionEvent(from: EventStatus, to: EventStatus): boolean {
  try {
    return eventStateOf(from).canTransitionTo(to)
  } catch (err) {
    // 모르는 상태에서는 어디로도 갈 수 없다(리팩터링 전과 같은 결과).
    if (err instanceof UnknownStateError) return false
    throw err
  }
}

/** 송금은 pending→sent→confirmed 순서로 한 단계씩만 이동한다. 되돌리기와 제자리는 거부. */
export function canTransitionTransfer(from: TransferStatus, to: TransferStatus): boolean {
  try {
    return transferStateOf(from).canTransitionTo(to)
  } catch (err) {
    if (err instanceof UnknownStateError) return false
    throw err
  }
}

/**
 * 정산 시작 후 이벤트 상태. transferCount는 만들 transfers 건수다.
 * 송금이 0건이면 확인할 것이 없으므로 settling을 거쳐 같은 batch에서 바로 settled가 된다.
 * open이 아니면 현재 상태 객체가 거부한다.
 */
export function startSettlement(status: EventStatus, transferCount: number): EventProgress {
  return eventStateOf(status).startSettlement(transferCount)
}

/**
 * 송금 1건이 confirmed가 된 뒤의 이벤트 상태.
 * pendingCount를 1 줄이고, 결과가 0이면 settled, 아니면 settling을 유지한다. settling이 아니면 거부한다.
 */
export function applyTransferConfirmed(event: Readonly<EventProgress>): EventProgress {
  return eventStateOf(event.status).confirmTransfer(event.pendingCount)
}
