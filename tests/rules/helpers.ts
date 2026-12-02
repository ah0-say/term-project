import { readFileSync } from 'node:fs'
import {
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, setDoc, Timestamp, type Firestore } from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach } from 'vitest'

// 에뮬레이터 주소는 firebase.json 설정(firestore 8080)을 그대로 쓴다.
// Rules 테스트는 가짜 토큰(authenticatedContext)을 쓰므로 auth 에뮬레이터(9099)에는 요청하지 않는다.
const firebaseJson = JSON.parse(readFileSync('firebase.json', 'utf8')) as {
  emulators: { firestore: { port: number } }
}

export const OWNER = 'owner'
export const MEMBER = 'alice'
export const MEMBER2 = 'bob'
export const OUTSIDER = 'mallory'

export const EID = 'e1'
export const RID = 'r1'
export const XID = 'x1'
export const INVITE_CODE = 'CODE1234'

const FIXED_TIME = Timestamp.fromMillis(1_700_000_000_000)

type EventStatus = 'open' | 'settling' | 'settled'
type TransferSeed = {
  fromUid: string
  toUid: string
  amount: number
  status: 'pending' | 'sent' | 'confirmed'
}

let env: RulesTestEnvironment

/** 테스트 파일마다 호출한다. 환경을 만들고, 각 테스트 전에 데이터를 지운다. */
export function setupRulesEnv(): void {
  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'demo-nbbang',
      firestore: {
        rules: readFileSync('firestore.rules', 'utf8'),
        host: '127.0.0.1',
        port: firebaseJson.emulators.firestore.port,
      },
    })
  })
  beforeEach(async () => {
    await env.clearFirestore()
  })
  afterAll(async () => {
    await env?.cleanup()
  })
}

/** uid로 로그인한 클라이언트. null이면 비로그인. 반환값은 모듈형 API에 그대로 넘길 수 있다. */
export function dbAs(uid: string | null): Firestore {
  const context = uid === null ? env.unauthenticatedContext() : env.authenticatedContext(uid)
  return context.firestore() as unknown as Firestore
}

/**
 * Rules를 끄고 이벤트 하나를 준비한다.
 * 방장 OWNER, 멤버 MEMBER와 MEMBER2, 차수 RID(참여자 3명), MEMBER가 만든 지출 XID.
 */
export async function seedEvent(
  options: {
    status?: EventStatus
    pendingCount?: number
    transfers?: Record<string, TransferSeed>
  } = {},
): Promise<void> {
  const { status = 'open', pendingCount = 0, transfers = {} } = options
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore() as unknown as Firestore
    await setDoc(doc(db, 'events', EID), {
      name: '제주도 여행',
      ownerId: OWNER,
      inviteCode: INVITE_CODE,
      status,
      pendingCount,
      settlementMode: 'pairwise',
      lastConfirmedTransferId: null,
      createdAt: FIXED_TIME,
      settledAt: status === 'settled' ? FIXED_TIME : null,
    })
    for (const [uid, role] of [
      [OWNER, 'owner'],
      [MEMBER, 'member'],
      [MEMBER2, 'member'],
    ] as const) {
      await setDoc(doc(db, 'events', EID, 'members', uid), {
        uid,
        displayName: uid,
        role,
        inviteCode: INVITE_CODE,
        joinedAt: FIXED_TIME,
      })
    }
    await setDoc(doc(db, 'events', EID, 'rounds', RID), {
      title: '1차 점심',
      order: 1,
      participantIds: [OWNER, MEMBER, MEMBER2],
      createdBy: OWNER,
    })
    await setDoc(doc(db, 'events', EID, 'rounds', RID, 'expenses', XID), validExpense(MEMBER, FIXED_TIME))
    for (const [tid, t] of Object.entries(transfers)) {
      await setDoc(doc(db, 'events', EID, 'transfers', tid), {
        ...t,
        ...(t.status !== 'pending' ? { sentAt: FIXED_TIME } : {}),
        ...(t.status === 'confirmed' ? { confirmedAt: FIXED_TIME } : {}),
      })
    }
  })
}

/** 차수 RID에 맞는 올바른 지출 문서. createdAt에는 보통 serverTimestamp()를 넘긴다. */
export function validExpense(createdBy: string, createdAt: unknown) {
  return {
    title: '점심',
    amount: 30000,
    splitType: 'equal',
    status: 'active',
    payerId: createdBy,
    shares: { [OWNER]: 10000, [MEMBER]: 10000, [MEMBER2]: 10000 },
    createdBy,
    createdAt,
  }
}
