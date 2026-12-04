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
