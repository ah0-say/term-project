import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { beforeEach, describe, it } from 'vitest'
import {
  dbAs,
  EID,
  MEMBER,
  MEMBER2,
  OUTSIDER,
  OWNER,
  RID,
  seedEvent,
  setupRulesEnv,
  validExpense,
  XID,
} from './helpers.ts'

setupRulesEnv()

const expenseRef = (db: Firestore, xid = XID) => doc(db, 'events', EID, 'rounds', RID, 'expenses', xid)

/** 정산 시작 batch: events open→settling과 transfers 1건 생성. */
function startSettlementBatch(db: Firestore) {
  const batch = writeBatch(db)
  batch.update(doc(db, 'events', EID), { status: 'settling', settlementMode: 'pairwise', pendingCount: 1 })
  batch.set(doc(db, 'events', EID, 'transfers', 't-new'), {
    fromUid: MEMBER,
    toUid: OWNER,
    amount: 10000,
    status: 'pending',
  })
  return batch.commit()
}

describe('멤버', () => {
  beforeEach(() => seedEvent())

  it('[멤버] 이벤트 읽기 → 허용', async () => {
    await assertSucceeds(getDoc(doc(dbAs(MEMBER), 'events', EID)))
  })

  it('[멤버] 차수 생성 → 허용', async () => {
    await assertSucceeds(
      setDoc(doc(dbAs(MEMBER), 'events', EID, 'rounds', 'r-new'), {
        title: '2차 카페',
        order: 2,
        participantIds: [OWNER, MEMBER],
        createdBy: MEMBER,
      }),
    )
  })

  it('[멤버] 서버 시간으로 지출 생성 → 허용', async () => {
    await assertSucceeds(setDoc(expenseRef(dbAs(MEMBER), 'x-new'), validExpense(MEMBER, serverTimestamp())))
  })

  it('[멤버] shares 키가 차수 참여자가 아닌 지출 생성 → 거절', async () => {
    await assertFails(
      setDoc(expenseRef(dbAs(MEMBER), 'x-new'), {
        ...validExpense(MEMBER, serverTimestamp()),
        shares: { [MEMBER]: 15000, [OUTSIDER]: 15000 },
      }),
    )
  })

  it('[멤버] 금액 상한(10,000,000원)과 같은 지출 생성 → 허용', async () => {
    await assertSucceeds(
      setDoc(expenseRef(dbAs(MEMBER), 'x-new'), {
        ...validExpense(MEMBER, serverTimestamp()),
        amount: 10_000_000,
        shares: { [OWNER]: 5_000_000, [MEMBER]: 5_000_000 },
      }),
    )
  })

  it('[멤버] 금액 상한을 넘는 지출(10,000,001원) 생성 → 거절', async () => {
    await assertFails(
      setDoc(expenseRef(dbAs(MEMBER), 'x-new'), {
        ...validExpense(MEMBER, serverTimestamp()),
        amount: 10_000_001,
        shares: { [OWNER]: 5_000_001, [MEMBER]: 5_000_000 },
      }),
    )
  })

  it('[멤버] createdAt이 서버 시간이 아닌 지출 생성 → 거절', async () => {
    await assertFails(setDoc(expenseRef(dbAs(MEMBER), 'x-new'), validExpense(MEMBER, Timestamp.now())))
  })

  it('[멤버] 본인 지출을 cancelled로 전환 → 허용', async () => {
    await assertSucceeds(updateDoc(expenseRef(dbAs(MEMBER)), { status: 'cancelled' }))
  })

  it('[멤버] 다른 사람 지출 수정 → 거절', async () => {
    await assertFails(updateDoc(expenseRef(dbAs(MEMBER2)), { title: '바꿈' }))
  })

  it('[멤버] 지출 삭제 → 거절', async () => {
    await assertFails(deleteDoc(expenseRef(dbAs(MEMBER))))
  })

  it('[멤버] 본인 displayName 수정 → 허용', async () => {
    await assertSucceeds(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'members', MEMBER), { displayName: '앨리스' }))
  })

  it('[멤버] 다른 멤버 displayName 수정 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'members', MEMBER2), { displayName: '바꿈' }))
  })

  it('[멤버] 본인 role을 owner로 변경 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'members', MEMBER), { role: 'owner' }))
  })

  it('[멤버] 다른 사람을 ownerId로 이벤트 생성 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(MEMBER), 'events', 'e-new'), {
        name: '새 이벤트',
        ownerId: OWNER,
        inviteCode: 'NEWCODE1',
        status: 'open',
        pendingCount: 0,
      }),
    )
  })

  it('[멤버] 방장이 아닌 멤버의 정산 시작 → 거절', async () => {
    await assertFails(startSettlementBatch(dbAs(MEMBER)))
  })

  it('[멤버] 0건 정산 직행(open→settled) → 거절', async () => {
    await assertFails(
      updateDoc(doc(dbAs(MEMBER), 'events', EID), {
        status: 'settled',
        pendingCount: 0,
        settledAt: serverTimestamp(),
      }),
    )
  })
})

describe('방장', () => {
  beforeEach(() => seedEvent())

  it('[방장] 이벤트와 방장 멤버 문서를 한 batch로 생성 → 허용', async () => {
    const db = dbAs(OWNER)
    const batch = writeBatch(db)
    batch.set(doc(db, 'events', 'e-new'), {
      name: '새 이벤트',
      ownerId: OWNER,
      inviteCode: 'NEWCODE1',
      status: 'open',
      pendingCount: 0,
      settlementMode: 'pairwise',
      lastConfirmedTransferId: null,
      createdAt: serverTimestamp(),
      settledAt: null,
    })
    batch.set(doc(db, 'events', 'e-new', 'members', OWNER), {
      uid: OWNER,
      displayName: OWNER,
      role: 'owner',
      inviteCode: 'NEWCODE1',
      joinedAt: serverTimestamp(),
    })
    await assertSucceeds(batch.commit())
  })

  it('[방장] 다른 사람 지출 수정 → 허용', async () => {
    await assertSucceeds(updateDoc(expenseRef(dbAs(OWNER)), { title: '점심 수정' }))
  })

  it('[방장] 지출 삭제 → 거절', async () => {
    await assertFails(deleteDoc(expenseRef(dbAs(OWNER))))
  })

  it('[방장] 정산 시작 batch(events settling + transfers 생성) → 허용', async () => {
    await assertSucceeds(startSettlementBatch(dbAs(OWNER)))
  })

  it('[방장] 정산 시작 없이 송금만 생성 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OWNER), 'events', EID, 'transfers', 't-new'), {
        fromUid: MEMBER,
        toUid: OWNER,
        amount: 10000,
        status: 'pending',
      }),
    )
  })

  it('[방장] 0건 정산 직행(open→settled) → 허용', async () => {
    // 한계 근거: Rules는 송금이 정말 0건인지 계산할 수 없어, 송금이 필요한 경우와 구분하지 못한다.
    await assertSucceeds(
      updateDoc(doc(dbAs(OWNER), 'events', EID), {
        status: 'settled',
        pendingCount: 0,
        settledAt: serverTimestamp(),
      }),
    )
  })

  it('[방장] transfers 생성이 포함된 batch에서 open→settled 직행 → 거절', async () => {
    const db = dbAs(OWNER)
    const batch = writeBatch(db)
    batch.update(doc(db, 'events', EID), { status: 'settled', pendingCount: 0, settledAt: serverTimestamp() })
    batch.set(doc(db, 'events', EID, 'transfers', 't-new'), {
      fromUid: MEMBER,
      toUid: OWNER,
      amount: 10000,
      status: 'pending',
    })
    await assertFails(batch.commit())
  })

  it('[방장] 이벤트 삭제 → 거절', async () => {
    await assertFails(deleteDoc(doc(dbAs(OWNER), 'events', EID)))
  })
})
