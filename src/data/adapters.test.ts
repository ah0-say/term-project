import { Timestamp, type DocumentData } from 'firebase/firestore'
import { describe, expect, it } from 'vitest'
import { settlePairwise } from '../domain/settlement'
import type { EventInfo, ExpenseInfo, MemberInfo, RoundInfo } from '../domain/types'
import {
  EventDocAdapter,
  ExpenseDocAdapter,
  InvalidDocumentError,
  MemberDocAdapter,
  RoundDocAdapter,
  type FirestoreDoc,
} from './adapters'

/** Firestore 문서 스냅샷 대역. 실제 DocumentSnapshot도 id와 data()로 읽힌다. */
function snap(id: string, data: DocumentData | undefined): FirestoreDoc {
  return { id, data: () => data } as FirestoreDoc
}

// ---- 리팩터링 전 화면 코드의 변환을 그대로 옮긴 것(비교 기준) ----
// EventDetailPage + EventListPage
function baselineEvent(id: string, data: DocumentData) {
  return {
    id,
    name: String(data.name ?? ''),
    status: data.status,
    ownerId: String(data.ownerId ?? ''),
    inviteCode: String(data.inviteCode ?? ''),
    createdAtMs: data.createdAt?.toMillis?.() ?? 0,
  }
}
// EventDetailPage
function baselineMember(id: string, data: DocumentData) {
  return {
    uid: id,
    displayName: String(data.displayName ?? '이름 없음'),
    role: data.role === 'owner' ? 'owner' : 'member',
  }
}
// RoundsSection
function baselineRound(id: string, data: DocumentData) {
  return {
    id,
    title: String(data.title ?? ''),
    order: Number(data.order ?? 0),
    participantIds: (data.participantIds ?? []) as string[],
  }
}
function baselineExpense(id: string, e: DocumentData) {
  return {
    id,
    title: String(e.title ?? ''),
    amount: Number(e.amount ?? 0),
    payerId: String(e.payerId ?? ''),
    splitType: e.splitType === 'custom' ? 'custom' : 'equal',
    shares: e.shares ?? {},
    status: e.status === 'cancelled' ? 'cancelled' : 'active',
    createdBy: String(e.createdBy ?? ''),
  }
}

const createdAt = Timestamp.fromMillis(1_700_000_000_000)

describe('EventDocAdapter', () => {
  const data = {
    name: '제주도 여행',
    ownerId: 'A',
    inviteCode: 'CODE1234',
    status: 'open',
    pendingCount: 0,
    createdAt,
  }

  it('Firestore 이벤트 문서를 EventInfo로 바꾼다', () => {
    const event: EventInfo = new EventDocAdapter(snap('e1', data))
    expect(event).toMatchObject({
      id: 'e1',
      name: '제주도 여행',
      status: 'open',
      ownerId: 'A',
      inviteCode: 'CODE1234',
      createdAtMs: 1_700_000_000_000,
    })
  })

  it('리팩터링 전 화면 코드와 같은 결과를 낸다', () => {
    for (const status of ['open', 'settling', 'settled']) {
      for (const d of [{ ...data, status }, { status }, { ...data, status, createdAt: null }]) {
        expect({ ...new EventDocAdapter(snap('e1', d)) }).toEqual(baselineEvent('e1', d))
      }
    }
  })

  it('serverTimestamp가 아직 반영되지 않아 createdAt이 null이면 0', () => {
    expect(new EventDocAdapter(snap('e1', { ...data, createdAt: null })).createdAtMs).toBe(0)
  })

  it('알 수 없는 status는 거부한다', () => {
    expect(() => new EventDocAdapter(snap('e1', { ...data, status: 'deleted' }))).toThrow(InvalidDocumentError)
    expect(() => new EventDocAdapter(snap('e1', { ...data, status: undefined }))).toThrow(InvalidDocumentError)
  })

  it('문서가 없으면 거부한다', () => {
    expect(() => new EventDocAdapter(snap('e1', undefined))).toThrow(InvalidDocumentError)
  })
})

describe('MemberDocAdapter', () => {
  it('Firestore 멤버 문서를 MemberInfo로 바꾸고 문서 id를 uid로 쓴다', () => {
    const member: MemberInfo = new MemberDocAdapter(
      snap('A', { uid: 'A', displayName: '에이', role: 'owner', inviteCode: 'CODE1234' }),
    )
    expect({ ...member }).toEqual({ uid: 'A', displayName: '에이', role: 'owner' })
  })

  it('owner가 아닌 role은 모두 member로 본다', () => {
    for (const role of ['member', 'admin', undefined]) {
      expect(new MemberDocAdapter(snap('B', { role })).role).toBe('member')
    }
  })

  it('리팩터링 전 화면 코드와 같은 결과를 낸다', () => {
    for (const d of [{ displayName: '비', role: 'member' }, { role: 'owner' }, {}]) {
      expect({ ...new MemberDocAdapter(snap('B', d)) }).toEqual(baselineMember('B', d))
    }
  })
})

describe('RoundDocAdapter', () => {
  it('Firestore 차수 문서를 RoundInfo로 바꾼다', () => {
    const round: RoundInfo = new RoundDocAdapter(
      snap('r1', { title: '1차 점심', order: 1, participantIds: ['A', 'B', 'C'], createdBy: 'A' }),
    )
    expect({ ...round }).toEqual({ id: 'r1', title: '1차 점심', order: 1, participantIds: ['A', 'B', 'C'] })
  })

  it('리팩터링 전 화면 코드와 같은 결과를 낸다', () => {
    for (const d of [{ title: '2차', order: 2, participantIds: ['A'] }, {}]) {
      expect({ ...new RoundDocAdapter(snap('r1', d)) }).toEqual(baselineRound('r1', d))
    }
  })

  it('participantIds가 배열이 아니거나 문자열이 아닌 값이 섞이면 걸러 낸다', () => {
    expect(new RoundDocAdapter(snap('r1', { participantIds: 'A' })).participantIds).toEqual([])
    expect(new RoundDocAdapter(snap('r1', { participantIds: ['A', 1, null, 'B'] })).participantIds).toEqual([
      'A',
      'B',
    ])
  })
})

describe('ExpenseDocAdapter', () => {
  const data = {
    title: '점심',
    amount: 30000,
    payerId: 'A',
    splitType: 'equal',
    shares: { A: 10000, B: 10000, C: 10000 },
    status: 'active',
    createdBy: 'A',
    createdAt,
  }

  it('Firestore 지출 문서를 ExpenseInfo로 바꾼다', () => {
    const expense: ExpenseInfo = new ExpenseDocAdapter(snap('x1', data))
    expect({ ...expense }).toEqual({
      id: 'x1',
      title: '점심',
      amount: 30000,
      payerId: 'A',
      splitType: 'equal',
      shares: { A: 10000, B: 10000, C: 10000 },
      status: 'active',
      createdBy: 'A',
    })
  })

  it('리팩터링 전 화면 코드와 같은 결과를 낸다', () => {
    for (const d of [data, { ...data, splitType: 'custom', status: 'cancelled' }, {}]) {
      expect({ ...new ExpenseDocAdapter(snap('x1', d)) }).toEqual(baselineExpense('x1', d))
    }
  })

  it('shares에서 숫자가 아닌 값은 버린다', () => {
    const expense = new ExpenseDocAdapter(snap('x1', { ...data, shares: { A: 10000, B: '10000', C: null } }))
    expect(expense.shares).toEqual({ A: 10000 })
  })
})

describe('Adapter와 도메인 계산의 협력', () => {
  it('Firestore 문서를 Adapter로 바꾸면 도메인 정산 함수가 그대로 계산한다 (SPEC 테스트 예시 1)', () => {
    const docs = [
      snap('x1', { amount: 30000, payerId: 'A', shares: { A: 10000, B: 10000, C: 10000 }, status: 'active' }),
      snap('x2', { amount: 15000, payerId: 'B', shares: { A: 5000, B: 5000, C: 5000 }, status: 'active' }),
      snap('x3', { amount: 99000, payerId: 'C', shares: { A: 33000, B: 33000, C: 33000 }, status: 'cancelled' }),
    ]
    const expenses: ExpenseInfo[] = docs.map((d) => new ExpenseDocAdapter(d))
    expect(settlePairwise(expenses)).toEqual([
      { fromUid: 'B', toUid: 'A', amount: 5000 },
      { fromUid: 'C', toUid: 'A', amount: 10000 },
      { fromUid: 'C', toUid: 'B', amount: 5000 },
    ])
  })
})
