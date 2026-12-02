import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { describe, it } from 'vitest'
import { dbAs, EID, MEMBER, MEMBER2, OWNER, seedEvent, setupRulesEnv } from './helpers.ts'

setupRulesEnv()

// t1: MEMBER→OWNER 10000 pending, t2: MEMBER2→OWNER 5000 sent. pendingCount 2.
const settling = (pendingCount = 2) =>
  seedEvent({
    status: 'settling',
    pendingCount,
    transfers: {
      t1: { fromUid: MEMBER, toUid: OWNER, amount: 10000, status: 'pending' },
      t2: { fromUid: MEMBER2, toUid: OWNER, amount: 5000, status: 'sent' },
    },
  })

const transferRef = (db: Firestore, tid: string) => doc(db, 'events', EID, 'transfers', tid)

/** 송금 확인 batch: transfer confirmed와 events 갱신을 함께 쓴다. */
function confirmBatch(db: Firestore, tid: string, eventUpdate: Record<string, unknown>) {
  const batch = writeBatch(db)
  batch.update(transferRef(db, tid), { status: 'confirmed', confirmedAt: serverTimestamp() })
  batch.update(doc(db, 'events', EID), eventUpdate)
  return batch.commit()
}

describe('송금 sent', () => {
  it('[멤버] 송금 목록 읽기 → 허용', async () => {
    await settling()
    await assertSucceeds(getDocs(collection(dbAs(MEMBER), 'events', EID, 'transfers')))
  })

  it('[멤버] 본인이 보낼 송금을 sent로 변경 → 허용', async () => {
    await settling()
    await assertSucceeds(updateDoc(transferRef(dbAs(MEMBER), 't1'), { status: 'sent', sentAt: serverTimestamp() }))
  })

  it('[멤버] 다른 사람이 보낼 송금을 sent로 변경 → 거절', async () => {
    await settling()
    await assertFails(updateDoc(transferRef(dbAs(MEMBER2), 't1'), { status: 'sent', sentAt: serverTimestamp() }))
  })

  it('[멤버] sent로 바꾸면서 송금 금액 변경 → 거절', async () => {
    await settling()
    await assertFails(
      updateDoc(transferRef(dbAs(MEMBER), 't1'), { status: 'sent', sentAt: serverTimestamp(), amount: 1 }),
    )
  })

  it('[멤버] sent로 바꾸면서 받는 사람 변경 → 거절', async () => {
    await settling()
    await assertFails(
      updateDoc(transferRef(dbAs(MEMBER), 't1'), { status: 'sent', sentAt: serverTimestamp(), toUid: MEMBER2 }),
    )
  })

  it('[방장] 송금 금액 변경 → 거절', async () => {
    await settling()
    await assertFails(updateDoc(transferRef(dbAs(OWNER), 't1'), { amount: 1 }))
  })

  it('[멤버] 송금 직접 생성 → 거절', async () => {
    await settling()
    await assertFails(
      setDoc(transferRef(dbAs(MEMBER), 't-new'), { fromUid: MEMBER2, toUid: MEMBER, amount: 1000, status: 'pending' }),
    )
  })

  it('[멤버] 송금 삭제 → 거절', async () => {
    await settling()
    await assertFails(deleteDoc(transferRef(dbAs(MEMBER), 't1')))
  })
})

describe('송금 confirmed와 events 갱신', () => {
  it('[방장] 받은 송금 confirmed와 pendingCount 1 감소를 한 batch로 → 허용', async () => {
    await settling()
    await assertSucceeds(confirmBatch(dbAs(OWNER), 't2', { pendingCount: 1, lastConfirmedTransferId: 't2' }))
  })

  it('[멤버] 다른 사람 송금 confirmed → 거절', async () => {
    await settling()
    await assertFails(confirmBatch(dbAs(MEMBER), 't2', { pendingCount: 1, lastConfirmedTransferId: 't2' }))
  })

  it('[방장] events 갱신 없이 송금만 confirmed → 거절', async () => {
    await settling()
    await assertFails(updateDoc(transferRef(dbAs(OWNER), 't2'), { status: 'confirmed', confirmedAt: serverTimestamp() }))
  })

  it('[멤버] transfer 없이 pendingCount 줄이기 → 거절', async () => {
    await settling()
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID), { pendingCount: 1, lastConfirmedTransferId: 't2' }))
  })

  it('[방장] transfer 없이 pendingCount 줄이기 → 거절', async () => {
    await settling()
    await assertFails(updateDoc(doc(dbAs(OWNER), 'events', EID), { pendingCount: 1, lastConfirmedTransferId: 't2' }))
  })

  it('[방장] pendingCount를 2 줄이며 confirmed → 거절', async () => {
    await settling()
    await assertFails(confirmBatch(dbAs(OWNER), 't2', { pendingCount: 0, lastConfirmedTransferId: 't2' }))
  })

  it('[방장] pending 송금을 sent 없이 바로 confirmed → 거절', async () => {
    await settling()
    await assertFails(confirmBatch(dbAs(OWNER), 't1', { pendingCount: 1, lastConfirmedTransferId: 't1' }))
  })

  it('[방장] 마지막 송금 confirmed와 settled 전환 → 허용', async () => {
    await settling(1)
    await assertSucceeds(
      confirmBatch(dbAs(OWNER), 't2', {
        pendingCount: 0,
        status: 'settled',
        settledAt: serverTimestamp(),
        lastConfirmedTransferId: 't2',
      }),
    )
  })

  it('[방장] 마지막 송금 confirmed인데 settled로 바꾸지 않음 → 거절', async () => {
    await settling(1)
    await assertFails(confirmBatch(dbAs(OWNER), 't2', { pendingCount: 0, lastConfirmedTransferId: 't2' }))
  })
})
