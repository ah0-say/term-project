import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { beforeEach, describe, it } from 'vitest'
import { dbAs, EID, INVITE_CODE, OUTSIDER, RID, seedEvent, setupRulesEnv, validExpense } from './helpers.ts'

setupRulesEnv()

function joinDoc(uid: string, role: string, inviteCode: string) {
  return { uid, displayName: uid, role, inviteCode, joinedAt: serverTimestamp() }
}

describe('비로그인', () => {
  beforeEach(() => seedEvent())

  it('[비로그인] 이벤트 읽기 → 거절', async () => {
    await assertFails(getDoc(doc(dbAs(null), 'events', EID)))
  })

  it('[비로그인] 이벤트 생성 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(null), 'events', 'e-new'), {
        name: '새 이벤트',
        ownerId: 'nobody',
        inviteCode: 'NEWCODE1',
        status: 'open',
        pendingCount: 0,
      }),
    )
  })

  it('[비로그인] 차수 목록 읽기 → 거절', async () => {
    await assertFails(getDocs(collection(dbAs(null), 'events', EID, 'rounds')))
  })

  it('[비로그인] 초대 코드로 가입 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(null), 'events', EID, 'members', OUTSIDER), joinDoc(OUTSIDER, 'member', INVITE_CODE)),
    )
  })
})

describe('비멤버', () => {
  beforeEach(() => seedEvent())

  it('[비멤버] 이벤트 읽기 → 거절', async () => {
    await assertFails(getDoc(doc(dbAs(OUTSIDER), 'events', EID)))
  })

  it('[비멤버] 멤버 목록 읽기 → 거절', async () => {
    await assertFails(getDocs(collection(dbAs(OUTSIDER), 'events', EID, 'members')))
  })

  it('[비멤버] 차수 목록 읽기 → 거절', async () => {
    await assertFails(getDocs(collection(dbAs(OUTSIDER), 'events', EID, 'rounds')))
  })

  it('[비멤버] 지출 목록 읽기 → 거절', async () => {
    await assertFails(getDocs(collection(dbAs(OUTSIDER), 'events', EID, 'rounds', RID, 'expenses')))
  })

  it('[비멤버] 송금 목록 읽기 → 거절', async () => {
    await assertFails(getDocs(collection(dbAs(OUTSIDER), 'events', EID, 'transfers')))
  })

  it('[비멤버] 차수 생성 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'rounds', 'r-new'), {
        title: '2차',
        order: 2,
        participantIds: [OUTSIDER],
        createdBy: OUTSIDER,
      }),
    )
  })

  it('[비멤버] 지출 생성 → 거절', async () => {
    await assertFails(
      setDoc(
        doc(dbAs(OUTSIDER), 'events', EID, 'rounds', RID, 'expenses', 'x-new'),
        validExpense(OUTSIDER, serverTimestamp()),
      ),
    )
  })

  it('[비멤버] 정산 시작 → 거절', async () => {
    await assertFails(
      updateDoc(doc(dbAs(OUTSIDER), 'events', EID), { status: 'settling', pendingCount: 1 }),
    )
  })

  it('[비멤버] 올바른 초대 코드로 가입 → 허용', async () => {
    await assertSucceeds(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'members', OUTSIDER), joinDoc(OUTSIDER, 'member', INVITE_CODE)),
    )
  })

  it('[비멤버] 잘못된 초대 코드로 가입 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'members', OUTSIDER), joinDoc(OUTSIDER, 'member', 'WRONG000')),
    )
  })

  it('[비멤버] 가입하면서 role owner 시도 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'members', OUTSIDER), joinDoc(OUTSIDER, 'owner', INVITE_CODE)),
    )
  })

  it('[비멤버] 다른 사람 uid로 가입 → 거절', async () => {
    await assertFails(
      setDoc(doc(dbAs(OUTSIDER), 'events', EID, 'members', 'someone'), joinDoc('someone', 'member', INVITE_CODE)),
    )
  })
})
