import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore'
import { beforeEach, describe, it } from 'vitest'
import {
  dbAs,
  EID,
  INVITE_CODE,
  MEMBER,
  OUTSIDER,
  OWNER,
  RID,
  seedEvent,
  setupRulesEnv,
  XID,
} from './helpers.ts'

setupRulesEnv()

describe('settled 이벤트는 읽기 전용', () => {
  beforeEach(() =>
    seedEvent({
      status: 'settled',
      pendingCount: 0,
      transfers: { t1: { fromUid: MEMBER, toUid: OWNER, amount: 10000, status: 'confirmed' } },
    }),
  )

  it('[멤버] settled 이벤트 읽기 → 허용', async () => {
    await assertSucceeds(getDoc(doc(dbAs(MEMBER), 'events', EID)))
  })

  it('[멤버] settled 이벤트에 차수 생성 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(MEMBER), 'events', EID, 'rounds', 'r-new'), {
        title: '추가',
        order: 2,
        participantIds: [MEMBER],
        createdBy: MEMBER,
      }),
    )
  })

  it('[멤버] settled 이벤트의 본인 지출 수정 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'rounds', RID, 'expenses', XID), { title: '바꿈' }))
  })

  it('[방장] settled 이벤트의 지출 취소 → 거절', async () => {
    await assertFails(
      updateDoc(doc(dbAs(OWNER), 'events', EID, 'rounds', RID, 'expenses', XID), { status: 'cancelled' }),
    )
  })

  it('[멤버] settled 이벤트의 본인 displayName 수정 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'members', MEMBER), { displayName: '바꿈' }))
  })

  it('[방장] settled 이벤트를 open으로 되돌리기 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(OWNER), 'events', EID), { status: 'open' }))
  })

  it('[방장] settled 이벤트를 settling으로 되돌리기 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(OWNER), 'events', EID), { status: 'settling', pendingCount: 1 }))
  })

  it('[방장] settled 이벤트 이름 수정 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(OWNER), 'events', EID), { name: '바꿈' }))
  })

  it('[멤버] settled 이벤트의 confirmed 송금 상태 변경 → 거절', async () => {
    await assertFails(updateDoc(doc(dbAs(MEMBER), 'events', EID, 'transfers', 't1'), { status: 'sent' }))
  })

  it('[비멤버] settled 이벤트에 올바른 초대 코드로 가입 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'members', OUTSIDER), {
        uid: OUTSIDER,
        displayName: OUTSIDER,
        role: 'member',
        inviteCode: INVITE_CODE,
        joinedAt: serverTimestamp(),
      }),
    )
  })
})
