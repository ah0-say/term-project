import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { describe, expect, it } from 'vitest'
import {
  FirestoreEventRepository,
  FirestoreMemberRepository,
  FirestoreRoundRepository,
  FirestoreTransferRepository,
} from '../../src/data/firestoreRepositories.ts'
import { planSettlement } from '../../src/domain/startSettlementPlan.ts'
import { pairwiseSettlement } from '../../src/domain/strategies.ts'
import { dbAs, MEMBER, MEMBER2, OUTSIDER, OWNER, setupRulesEnv } from './helpers.ts'

// 화면이 쓰는 Firestore 저장소 구현체를 실제 에뮬레이터와 firestore.rules 위에서 실행한다.
// 각 역할의 클라이언트로 저장소를 만들어, 저장소가 쓰는 경로, 필드, batch, 트랜잭션이 Rules를 통과하는지 확인한다.

setupRulesEnv()

function reposAs(uid: string) {
  const db = dbAs(uid)
  return {
    events: new FirestoreEventRepository(db),
    members: new FirestoreMemberRepository(db),
    rounds: new FirestoreRoundRepository(db),
    transfers: new FirestoreTransferRepository(db),
  }
}

const CODE = 'REPO1234'

/** 방장이 이벤트를 만들고 멤버 2명이 가입한 상태. */
async function createEvent() {
  const eid = await reposAs(OWNER).events.createWithOwner({
    name: '저장소 테스트',
    ownerId: OWNER,
    ownerName: OWNER,
    inviteCode: CODE,
  })
  await reposAs(MEMBER).members.join(eid, { uid: MEMBER, displayName: MEMBER, inviteCode: CODE })
  await reposAs(MEMBER2).members.join(eid, { uid: MEMBER2, displayName: MEMBER2, inviteCode: CODE })
  return eid
}

/** 차수 1개, MEMBER가 30000원 결제(3명 균등)한 지출 1개. */
async function addLunch(eid: string) {
  const repo = reposAs(MEMBER).rounds
  await repo.addRound(eid, { title: '1차 점심', order: 1, participantIds: [OWNER, MEMBER, MEMBER2], createdBy: MEMBER })
  const [round] = await repo.listWithExpenses(eid)
  await repo.addExpense(eid, round.id, {
    title: '점심',
    amount: 30000,
    payerId: MEMBER,
    splitType: 'equal',
    shares: { [OWNER]: 10000, [MEMBER]: 10000, [MEMBER2]: 10000 },
    createdBy: MEMBER,
  })
}

describe('Firestore 저장소 구현체 + Rules', () => {
  it('[방장] EventRepository.createWithOwner → 허용', async () => {
    const eid = await createEvent()
    expect(await reposAs(OWNER).events.findById(eid)).toMatchObject({ status: 'open', ownerId: OWNER })
    expect((await reposAs(MEMBER).members.listByEvent(eid)).map((m) => m.role)).toEqual(['owner', 'member', 'member'])
  })

  it('[멤버] EventRepository.findByMember → 허용', async () => {
    const eid = await createEvent()
    expect((await reposAs(MEMBER).events.findByMember(MEMBER)).map((e) => e.id)).toEqual([eid])
  })

  it('[비멤버] MemberRepository.join(잘못된 초대 코드) → 거절', async () => {
    const eid = await createEvent()
    await assertFails(reposAs(OUTSIDER).members.join(eid, { uid: OUTSIDER, displayName: OUTSIDER, inviteCode: 'WRONG000' }))
  })

  it('[멤버] RoundRepository 차수와 지출 추가, 취소 → 허용', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const repo = reposAs(MEMBER).rounds
    const [round] = await repo.listWithExpenses(eid)
    await assertSucceeds(repo.cancelExpense(eid, round.id, round.expenses[0].id))
    expect((await repo.listWithExpenses(eid))[0].expenses[0].status).toBe('cancelled')
  })

  it('[멤버] RoundRepository.restoreExpense(이벤트 open) → 허용', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const repo = reposAs(MEMBER).rounds
    const [round] = await repo.listWithExpenses(eid)
    await repo.cancelExpense(eid, round.id, round.expenses[0].id)
    await assertSucceeds(repo.restoreExpense(eid, round.id, round.expenses[0].id))
    expect((await repo.listWithExpenses(eid))[0].expenses[0].status).toBe('active')
  })

  it('[멤버] 정산 시작 뒤 RoundRepository.restoreExpense → 거절', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const repo = reposAs(MEMBER).rounds
    const [round] = await repo.listWithExpenses(eid)
    await repo.cancelExpense(eid, round.id, round.expenses[0].id)
    // 취소한 지출뿐이라 송금 0건, 이벤트는 settled로 바로 간다.
    await reposAs(OWNER).events.startSettlement(eid, planSettlement([], pairwiseSettlement))
    await assertFails(repo.restoreExpense(eid, round.id, round.expenses[0].id))
  })

  it('[멤버] EventRepository.startSettlement → 거절', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const expenses = (await reposAs(MEMBER).rounds.listWithExpenses(eid)).flatMap((r) => r.expenses)
    await assertFails(reposAs(MEMBER).events.startSettlement(eid, planSettlement(expenses, pairwiseSettlement)))
  })

  it('[방장] 0건 EventRepository.startSettlement → 허용(settled 직행)', async () => {
    const eid = await createEvent()
    await assertSucceeds(reposAs(OWNER).events.startSettlement(eid, planSettlement([], pairwiseSettlement)))
    expect((await reposAs(OWNER).events.findById(eid))?.status).toBe('settled')
  })

  it('[방장·멤버] 정산 시작 → sent → confirmed로 완료까지 → 허용', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const owner = reposAs(OWNER)
    const expenses = (await owner.rounds.listWithExpenses(eid)).flatMap((r) => r.expenses)
    await assertSucceeds(owner.events.startSettlement(eid, planSettlement(expenses, pairwiseSettlement)))

    // MEMBER가 결제했으므로 OWNER→MEMBER, MEMBER2→MEMBER 두 건.
    const list = await owner.transfers.listByEvent(eid)
    expect(list.map((t) => [t.fromUid, t.toUid, t.amount, t.status])).toEqual([
      [MEMBER2, MEMBER, 10000, 'pending'],
      [OWNER, MEMBER, 10000, 'pending'],
    ])

    for (const t of list) {
      await assertSucceeds(reposAs(t.fromUid).transfers.markSent(eid, t.id))
      await assertSucceeds(reposAs(t.toUid).transfers.confirm(eid, t.id))
    }
    expect(await owner.events.findById(eid)).toMatchObject({ status: 'settled' })
  })

  it('[멤버] 다른 사람 송금을 TransferRepository.confirm → 거절', async () => {
    const eid = await createEvent()
    await addLunch(eid)
    const owner = reposAs(OWNER)
    const expenses = (await owner.rounds.listWithExpenses(eid)).flatMap((r) => r.expenses)
    await owner.events.startSettlement(eid, planSettlement(expenses, pairwiseSettlement))
    const [t] = await owner.transfers.listByEvent(eid)
    await reposAs(t.fromUid).transfers.markSent(eid, t.id)
    // 받는 사람은 MEMBER. 보낸 사람이 직접 확인하려 하면 거절된다.
    await assertFails(reposAs(t.fromUid).transfers.confirm(eid, t.id))
  })
})
