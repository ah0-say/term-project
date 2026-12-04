import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ConfirmedTransferState,
  eventStateOf,
  OpenEventState,
  PendingTransferState,
  SentTransferState,
  SettledEventState,
  SettlingEventState,
  transferStateOf,
  UnknownStateError,
} from './states'
import { applyTransferConfirmed, canTransitionEvent, canTransitionTransfer, startSettlement } from './status'
import type { EventProgress, EventStatus, TransferStatus } from './types'

const EVENT_STATUSES: EventStatus[] = ['open', 'settling', 'settled']
const TRANSFER_STATUSES: TransferStatus[] = ['pending', 'sent', 'confirmed']

// ---- 리팩터링 전 코드를 그대로 옮긴 것(비교 기준) ----
// src/domain/status.ts의 다음 상태 표
const BASELINE_NEXT_EVENT: Record<EventStatus, EventStatus | null> = { open: 'settling', settling: 'settled', settled: null }
const BASELINE_NEXT_TRANSFER: Record<TransferStatus, TransferStatus | null> = {
  pending: 'sent',
  sent: 'confirmed',
  confirmed: null,
}
// EventDetailPage, EventListPage, TransferSection의 status 문자열 조건
const baselineEventUi = (s: EventStatus) => ({
  inviteAndEdit: s === 'open', // 초대 링크, RoundsSection editable
  startButton: s === 'open', // isOwner && event.status === 'open'
  transfers: s !== 'open', // TransferSection 표시
  transfersReadOnly: s === 'settled', // TransferSection readOnly
  archived: s === 'settled', // 보관함 분류, 읽기 전용 안내
})
const baselineTransferUi = (s: TransferStatus) => ({ sentCheckbox: s === 'pending', confirmButton: s === 'sent' })

afterEach(() => vi.restoreAllMocks())

describe('상태별 클래스', () => {
  it('status 값마다 해당 상태 클래스의 객체를 돌려준다', () => {
    expect(eventStateOf('open')).toBeInstanceOf(OpenEventState)
    expect(eventStateOf('settling')).toBeInstanceOf(SettlingEventState)
    expect(eventStateOf('settled')).toBeInstanceOf(SettledEventState)
    expect(transferStateOf('pending')).toBeInstanceOf(PendingTransferState)
    expect(transferStateOf('sent')).toBeInstanceOf(SentTransferState)
    expect(transferStateOf('confirmed')).toBeInstanceOf(ConfirmedTransferState)
    for (const s of EVENT_STATUSES) expect(eventStateOf(s).status).toBe(s)
    for (const s of TRANSFER_STATUSES) expect(transferStateOf(s).status).toBe(s)
  })

  it('모르는 status는 UnknownStateError로 거부한다', () => {
    expect(() => eventStateOf('deleted' as EventStatus)).toThrow(UnknownStateError)
    expect(() => transferStateOf('refunded' as TransferStatus)).toThrow(UnknownStateError)
    // 객체 기본 속성 이름도 상태로 인정하지 않는다.
    expect(() => eventStateOf('toString' as EventStatus)).toThrow(UnknownStateError)
  })
})

describe('상태가 답하는 화면 동작 = 리팩터링 전 화면의 status 조건', () => {
  it('이벤트 상태', () => {
    for (const s of EVENT_STATUSES) {
      const state = eventStateOf(s)
      const before = baselineEventUi(s)
      expect(state.isEditable).toBe(before.inviteAndEdit)
      expect(state.canStartSettlement).toBe(before.startButton)
      expect(state.showsTransfers).toBe(before.transfers)
      expect(state.isArchived).toBe(before.archived)
      // 송금 목록이 보이는 상태에서만 readOnly가 의미 있다.
      if (state.showsTransfers) expect(!state.acceptsTransferUpdates).toBe(before.transfersReadOnly)
    }
  })

  it('송금 상태', () => {
    for (const s of TRANSFER_STATUSES) {
      expect(transferStateOf(s).canMarkSent).toBe(baselineTransferUi(s).sentCheckbox)
      expect(transferStateOf(s).canConfirm).toBe(baselineTransferUi(s).confirmButton)
    }
  })
})

describe('허용되지 않은 전이는 거부', () => {
  it('이벤트: 모든 (현재, 다음) 쌍에서 리팩터링 전 표와 같은 결과', () => {
    for (const from of EVENT_STATUSES) {
      for (const to of EVENT_STATUSES) {
        expect(eventStateOf(from).canTransitionTo(to)).toBe(BASELINE_NEXT_EVENT[from] === to)
        expect(canTransitionEvent(from, to)).toBe(BASELINE_NEXT_EVENT[from] === to)
      }
    }
    expect(eventStateOf('open').canTransitionTo('settled')).toBe(false) // 0건 직행은 startSettlement만 돌려준다
  })

  it('송금: 모든 (현재, 다음) 쌍에서 리팩터링 전 표와 같은 결과', () => {
    for (const from of TRANSFER_STATUSES) {
      for (const to of TRANSFER_STATUSES) {
        expect(transferStateOf(from).canTransitionTo(to)).toBe(BASELINE_NEXT_TRANSFER[from] === to)
        expect(canTransitionTransfer(from, to)).toBe(BASELINE_NEXT_TRANSFER[from] === to)
      }
    }
  })

  it('모르는 status에서의 전이는 false (리팩터링 전과 같음)', () => {
    expect(canTransitionEvent('x' as EventStatus, 'settling')).toBe(false)
    expect(canTransitionTransfer(undefined as unknown as TransferStatus, 'confirmed')).toBe(false)
  })

  it('open이 아닌 상태의 정산 시작, settling이 아닌 상태의 송금 확인은 기존 문구로 거부한다', () => {
    for (const s of ['settling', 'settled'] as const) {
      expect(() => eventStateOf(s).startSettlement(1)).toThrow('진행 중(open)인 이벤트만 정산을 시작할 수 있습니다.')
    }
    for (const s of ['open', 'settled'] as const) {
      expect(() => eventStateOf(s).confirmTransfer(1)).toThrow(
        '정산 중(settling)인 이벤트에서만 송금을 확인할 수 있습니다.',
      )
    }
  })
})

describe('Context(status.ts)와 상태 객체의 협력', () => {
  it('startSettlement, applyTransferConfirmed는 현재 상태 객체에 맡긴다', () => {
    const open = vi.spyOn(eventStateOf('open'), 'startSettlement')
    const settling = vi.spyOn(eventStateOf('settling'), 'confirmTransfer')

    expect(startSettlement('open', 2)).toEqual({ status: 'settling', pendingCount: 2 })
    expect(applyTransferConfirmed({ status: 'settling', pendingCount: 2 })).toEqual({ status: 'settling', pendingCount: 1 })

    expect(open).toHaveBeenCalledWith(2)
    expect(settling).toHaveBeenCalledWith(2)
  })

  it('정산 시작부터 마지막 확인까지 상태 객체가 바뀌며 화면 동작도 바뀐다', () => {
    const seen: string[] = []
    const record = (p: EventProgress) => {
      const s = eventStateOf(p.status)
      seen.push(`${p.status}/${p.pendingCount} 편집${s.isEditable ? 'O' : 'X'} 송금표시${s.acceptsTransferUpdates ? 'O' : 'X'} 보관${s.isArchived ? 'O' : 'X'}`)
    }

    let progress: EventProgress = { status: 'open', pendingCount: 0 }
    record(progress)
    progress = startSettlement(progress.status, 2)
    record(progress)
    progress = applyTransferConfirmed(progress)
    record(progress)
    progress = applyTransferConfirmed(progress)
    record(progress)

    expect(seen).toEqual([
      'open/0 편집O 송금표시X 보관X',
      'settling/2 편집X 송금표시O 보관X',
      'settling/1 편집X 송금표시O 보관X',
      'settled/0 편집X 송금표시X 보관O',
    ])
    // 마지막 상태에서는 더 갈 곳이 없다.
    expect(() => applyTransferConfirmed(progress)).toThrow()
    expect(() => startSettlement(progress.status, 0)).toThrow()
  })

  it('송금 0건이면 open에서 바로 settled 상태 객체가 된다', () => {
    expect(eventStateOf(startSettlement('open', 0).status)).toBeInstanceOf(SettledEventState)
  })
})
