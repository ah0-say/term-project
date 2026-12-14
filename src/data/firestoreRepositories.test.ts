import type { Firestore } from 'firebase/firestore'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TransferNotSentError,
  type EventRepository,
  type MemberRepository,
  type RoundRepository,
  type TransferRepository,
} from '../domain/repositories'
import { AddExpenseCommand, CancelExpenseCommand, CommandHistory } from '../domain/commands'
import { planSettlement } from '../domain/startSettlementPlan'
import { pairwiseSettlement, reducedSettlement } from '../domain/strategies'
import { strategyFactory } from '../domain/strategyFactory'
import { SettlementService } from '../services/settlementService'
import {
  FirestoreEventRepository,
  FirestoreMemberRepository,
  FirestoreRoundRepository,
  FirestoreTransferRepository,
} from './firestoreRepositories'
import { SnapshotStore } from '../store/store'

// 에뮬레이터 없이 저장소 구현체를 실행하려고 firebase/firestore 함수를 메모리 대역으로 바꾼다.
// 문서는 경로("events/e1/members/A")를 키로 저장한다. 실제 Firestore와의 동작은 tests/rules/repositories.test.ts가 확인한다.
const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>
  type DocRef = { kind: 'doc'; path: string; id: string; parent: CollRef }
  type CollRef = { kind: 'coll'; path: string; id: string; parent: DocRef | null }
  type Constraint = { type: 'where'; field: string; value: unknown } | { type: 'orderBy'; field: string }
  type Source = CollRef | { kind: 'group'; id: string }
  type Query = { kind: 'query'; source: Source; constraints: Constraint[] }

  const store = new Map<string, Data>()
  let autoId = 0
  let clock = 0

  const split = (path: string) => path.split('/')
  function collRef(path: string): CollRef {
    const parts = split(path)
    const parentPath = parts.slice(0, -1).join('/')
    return { kind: 'coll', path, id: parts[parts.length - 1], parent: parentPath ? docRef(parentPath) : null }
  }
  function docRef(path: string): DocRef {
    const parts = split(path)
    return { kind: 'doc', path, id: parts[parts.length - 1], parent: collRef(parts.slice(0, -1).join('/')) }
  }
  function base(b: unknown): string {
    return (b as { path?: string }).path ?? ''
  }
  function join(...parts: string[]) {
    return parts.filter(Boolean).join('/')
  }
  function snap(ref: DocRef) {
    const data = store.get(ref.path)
    return { id: ref.id, ref, exists: () => data !== undefined, data: () => (data ? { ...data } : undefined) }
  }
  function sortKey(v: unknown): number {
    const t = v as { toMillis?: () => number } | number
    return typeof t === 'number' ? t : (t?.toMillis?.() ?? 0)
  }
  function applySet(ref: DocRef, data: Data) {
    store.set(ref.path, { ...data })
  }
  function applyUpdate(ref: DocRef, data: Data) {
    const prev = store.get(ref.path)
    if (!prev) throw Object.assign(new Error(`not found: ${ref.path}`), { code: 'not-found' })
    store.set(ref.path, { ...prev, ...data })
  }
  function runQuery(q: Query | CollRef) {
    const { source, constraints } = q.kind === 'query' ? q : { source: q, constraints: [] }
    let paths = [...store.keys()].filter((p) => {
      const parts = split(p)
      return source.kind === 'group'
        ? parts[parts.length - 2] === source.id
        : parts.slice(0, -1).join('/') === source.path
    })
    for (const c of constraints) {
      if (c.type === 'where') paths = paths.filter((p) => store.get(p)?.[c.field] === c.value)
      // Firestore처럼 정렬 필드가 없는 문서는 결과에서 빠진다.
      if (c.type === 'orderBy') {
        paths = paths
          .filter((p) => store.get(p)?.[c.field] !== undefined)
          .sort((a, b) => sortKey(store.get(a)?.[c.field]) - sortKey(store.get(b)?.[c.field]))
      }
    }
    return { docs: paths.map((p) => snap(docRef(p))) }
  }
  // onSnapshot 대역: 쓰기 한 번(단일 쓰기, batch, 트랜잭션)이 끝날 때마다 모든 구독에 새 스냅샷을 보낸다.
  const watchers = new Set<() => void>()
  function changed() {
    for (const emit of [...watchers]) emit()
  }

  return {
    store,
    watcherCount: () => watchers.size,
    reset() {
      store.clear()
      watchers.clear()
      autoId = 0
      clock = 0
    },
    mod: {
      doc: (b: unknown, ...segs: string[]) =>
        docRef(segs.length === 0 ? join(base(b), `auto${++autoId}`) : join(base(b), ...segs)),
      collection: (b: unknown, ...segs: string[]) => collRef(join(base(b), ...segs)),
      collectionGroup: (_db: unknown, id: string) => ({ kind: 'group', id }),
      query: (source: Source, ...constraints: Constraint[]): Query => ({ kind: 'query', source, constraints }),
      where: (field: string, _op: '==', value: unknown) => ({ type: 'where', field, value }),
      orderBy: (field: string) => ({ type: 'orderBy', field }),
      // 서버 시간 대신 호출할 때마다 커지는 시각을 넣어 생성 순서를 흉내 낸다.
      serverTimestamp: () => {
        const ms = ++clock
        return { toMillis: () => ms }
      },
      getDoc: async (ref: DocRef) => snap(ref),
      getDocs: async (q: Query | CollRef) => runQuery(q),
      onSnapshot: (target: DocRef | Query | CollRef, next: (s: unknown) => void) => {
        const emit = () => next(target.kind === 'doc' ? snap(target) : runQuery(target))
        watchers.add(emit)
        emit()
        return () => void watchers.delete(emit)
      },
      setDoc: async (ref: DocRef, data: Data) => {
        applySet(ref, data)
        changed()
      },
      addDoc: async (coll: CollRef, data: Data) => {
        const ref = docRef(join(coll.path, `auto${++autoId}`))
        applySet(ref, data)
        changed()
        return ref
      },
      updateDoc: async (ref: DocRef, data: Data) => {
        applyUpdate(ref, data)
        changed()
      },
      writeBatch: () => {
        const ops: (() => void)[] = []
        return {
          set: (ref: DocRef, data: Data) => void ops.push(() => applySet(ref, data)),
          update: (ref: DocRef, data: Data) => void ops.push(() => applyUpdate(ref, data)),
          commit: async () => {
            ops.forEach((op) => op())
            changed()
          },
        }
      },
      // 트랜잭션: 함수가 끝까지 성공해야 쓰기를 반영한다. 예외가 나면 아무것도 바뀌지 않는다.
      runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
        const ops: (() => void)[] = []
        await fn({
          get: async (ref: DocRef) => snap(ref),
          update: (ref: DocRef, data: Data) => void ops.push(() => applyUpdate(ref, data)),
        })
        ops.forEach((op) => op())
        changed()
      },
    },
  }
})

vi.mock('firebase/firestore', () => fake.mod)

const db = {} as Firestore
// 화면과 같은 방식으로 인터페이스 타입으로만 받는다.
const events: EventRepository = new FirestoreEventRepository(db)
const members: MemberRepository = new FirestoreMemberRepository(db)
const rounds: RoundRepository = new FirestoreRoundRepository(db)
const transfers: TransferRepository = new FirestoreTransferRepository(db)

const stored = (path: string) => fake.store.get(path)

beforeEach(() => fake.reset())

/** 방장 A, 멤버 B, C가 있는 이벤트를 저장소로 만든다. */
async function eventWithMembers() {
  const eid = await events.createWithOwner({ name: '제주도 여행', ownerId: 'A', ownerName: '에이', inviteCode: 'CODE1234' })
  await members.join(eid, { uid: 'B', displayName: '비', inviteCode: 'CODE1234' })
  await members.join(eid, { uid: 'C', displayName: '씨', inviteCode: 'CODE1234' })
  return eid
}

describe('EventRepository (Firestore 구현체)', () => {
  it('createWithOwner는 이벤트 문서와 방장 멤버 문서를 만들고 새 id를 돌려준다', async () => {
    const eid = await events.createWithOwner({ name: '제주도 여행', ownerId: 'A', ownerName: '에이', inviteCode: 'CODE1234' })

    expect(stored(`events/${eid}`)).toMatchObject({
      name: '제주도 여행',
      ownerId: 'A',
      inviteCode: 'CODE1234',
      status: 'open',
      pendingCount: 0,
      settlementMode: 'pairwise',
      lastConfirmedTransferId: null,
      settledAt: null,
    })
    expect(stored(`events/${eid}/members/A`)).toMatchObject({
      uid: 'A',
      displayName: '에이',
      role: 'owner',
      inviteCode: 'CODE1234',
    })
  })

  it('findById는 Adapter로 바꾼 EventInfo를, 없으면 null을 돌려준다', async () => {
    const eid = await eventWithMembers()
    expect(await events.findById(eid)).toMatchObject({ id: eid, name: '제주도 여행', status: 'open', ownerId: 'A' })
    expect(await events.findById('missing')).toBeNull()
  })

  it('findByMember는 그 사람이 멤버인 이벤트만 돌려준다', async () => {
    const e1 = await eventWithMembers()
    const e2 = await events.createWithOwner({ name: '다른 모임', ownerId: 'D', ownerName: '디', inviteCode: 'CODE5678' })

    expect((await events.findByMember('B')).map((e) => e.id)).toEqual([e1])
    expect((await events.findByMember('D')).map((e) => e.id)).toEqual([e2])
    expect(await events.findByMember('nobody')).toEqual([])
  })

  it('startSettlement: 송금이 있으면 settling, pendingCount, pending 송금을 한 번에 저장한다 (SPEC 예시 1)', async () => {
    const eid = await eventWithMembers()
    const plan = planSettlement(
      [
        { amount: 30000, payerId: 'A', shares: { A: 10000, B: 10000, C: 10000 }, status: 'active' },
        { amount: 15000, payerId: 'B', shares: { A: 5000, B: 5000, C: 5000 }, status: 'active' },
      ],
      pairwiseSettlement,
    )
    await events.startSettlement(eid, plan)

    expect(stored(`events/${eid}`)).toMatchObject({ status: 'settling', settlementMode: 'pairwise', pendingCount: 3 })
    expect((await transfers.listByEvent(eid)).map(({ fromUid, toUid, amount, status }) => ({ fromUid, toUid, amount, status }))).toEqual([
      { fromUid: 'B', toUid: 'A', amount: 5000, status: 'pending' },
      { fromUid: 'C', toUid: 'A', amount: 10000, status: 'pending' },
      { fromUid: 'C', toUid: 'B', amount: 5000, status: 'pending' },
    ])
  })

  it('startSettlement: 송금이 0건이면 transfers 없이 settled로 끝낸다', async () => {
    const eid = await eventWithMembers()
    await events.startSettlement(eid, planSettlement([], reducedSettlement))

    const event = stored(`events/${eid}`)
    expect(event).toMatchObject({ status: 'settled', settlementMode: 'reduced', pendingCount: 0 })
    expect(event?.settledAt).not.toBeNull()
    expect(await transfers.listByEvent(eid)).toEqual([])
  })
})

describe('MemberRepository (Firestore 구현체)', () => {
  it('join은 role member로 가입하고, listByEvent는 가입 순서대로 돌려준다', async () => {
    const eid = await eventWithMembers()
    expect(stored(`events/${eid}/members/B`)).toMatchObject({ uid: 'B', role: 'member', inviteCode: 'CODE1234' })
    expect(await members.listByEvent(eid)).toEqual([
      { uid: 'A', displayName: '에이', role: 'owner' },
      { uid: 'B', displayName: '비', role: 'member' },
      { uid: 'C', displayName: '씨', role: 'member' },
    ])
  })

  it('isMember는 멤버 문서가 있는지 돌려준다', async () => {
    const eid = await eventWithMembers()
    expect(await members.isMember(eid, 'B')).toBe(true)
    expect(await members.isMember(eid, 'Z')).toBe(false)
  })
})

describe('RoundRepository (Firestore 구현체)', () => {
  it('차수는 order 순, 지출은 생성 순으로 돌려주고 지출은 active로 만든다', async () => {
    const eid = await eventWithMembers()
    await rounds.addRound(eid, { title: '2차 카페', order: 2, participantIds: ['A', 'B'], createdBy: 'B' })
    await rounds.addRound(eid, { title: '1차 점심', order: 1, participantIds: ['A', 'B', 'C'], createdBy: 'A' })
    const [first] = await rounds.listWithExpenses(eid)
    await rounds.addExpense(eid, first.id, {
      title: '김밥',
      amount: 9000,
      payerId: 'A',
      splitType: 'equal',
      shares: { A: 3000, B: 3000, C: 3000 },
      createdBy: 'A',
    })
    await rounds.addExpense(eid, first.id, {
      title: '라면',
      amount: 6000,
      payerId: 'B',
      splitType: 'custom',
      shares: { A: 1000, B: 2000, C: 3000 },
      createdBy: 'B',
    })

    const list = await rounds.listWithExpenses(eid)
    expect(list.map((r) => [r.title, r.order, r.participantIds])).toEqual([
      ['1차 점심', 1, ['A', 'B', 'C']],
      ['2차 카페', 2, ['A', 'B']],
    ])
    expect(list[0].expenses.map((x) => [x.title, x.status, x.splitType])).toEqual([
      ['김밥', 'active', 'equal'],
      ['라면', 'active', 'custom'],
    ])
    expect(list[1].expenses).toEqual([])
  })

  it('cancelExpense는 문서를 지우지 않고 status를 cancelled로 바꾼다', async () => {
    const eid = await eventWithMembers()
    await rounds.addRound(eid, { title: '1차', order: 1, participantIds: ['A', 'B'], createdBy: 'A' })
    const [round] = await rounds.listWithExpenses(eid)
    await rounds.addExpense(eid, round.id, {
      title: '점심',
      amount: 2000,
      payerId: 'A',
      splitType: 'equal',
      shares: { A: 1000, B: 1000 },
      createdBy: 'A',
    })
    const [expense] = (await rounds.listWithExpenses(eid))[0].expenses
    await rounds.cancelExpense(eid, round.id, expense.id)

    const after = (await rounds.listWithExpenses(eid))[0].expenses
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: expense.id, status: 'cancelled', amount: 2000 })
  })

  it('addExpense는 새 지출 id를 돌려주고, restoreExpense는 cancelled를 active로 복구한다', async () => {
    const eid = await eventWithMembers()
    await rounds.addRound(eid, { title: '1차', order: 1, participantIds: ['A', 'B'], createdBy: 'A' })
    const [round] = await rounds.listWithExpenses(eid)
    const xid = await rounds.addExpense(eid, round.id, {
      title: '점심',
      amount: 2000,
      payerId: 'A',
      splitType: 'equal',
      shares: { A: 1000, B: 1000 },
      createdBy: 'A',
    })
    expect((await rounds.listWithExpenses(eid))[0].expenses.map((x) => x.id)).toEqual([xid])

    await rounds.cancelExpense(eid, round.id, xid)
    await rounds.restoreExpense(eid, round.id, xid)
    expect((await rounds.listWithExpenses(eid))[0].expenses[0]).toMatchObject({ id: xid, status: 'active' })
  })

  it('[Command] 저장소 구현체를 Receiver로 쓴 지출 추가·취소와 되돌리기', async () => {
    const eid = await eventWithMembers()
    await rounds.addRound(eid, { title: '1차', order: 1, participantIds: ['A', 'B'], createdBy: 'A' })
    const [round] = await rounds.listWithExpenses(eid)
    const history = new CommandHistory()
    const statuses = async () => (await rounds.listWithExpenses(eid))[0].expenses.map((x) => [x.title, x.status])

    await history.run(
      new AddExpenseCommand(rounds, eid, round.id, {
        title: '점심',
        amount: 2000,
        payerId: 'A',
        splitType: 'equal',
        shares: { A: 1000, B: 1000 },
        createdBy: 'A',
      }),
    )
    const [lunch] = (await rounds.listWithExpenses(eid))[0].expenses
    await history.run(new CancelExpenseCommand(rounds, eid, round.id, lunch.id, lunch.title))
    expect(await statuses()).toEqual([['점심', 'cancelled']])

    await history.undo()
    expect(await statuses()).toEqual([['점심', 'active']])
    await history.undo()
    // 추가를 되돌려도 문서는 지우지 않고 cancelled로 남긴다.
    expect(await statuses()).toEqual([['점심', 'cancelled']])
    expect(history.nextUndoLabel).toBeNull()
  })
})

describe('TransferRepository (Firestore 구현체)', () => {
  /** 송금 2건(B→A, C→A)으로 정산을 시작한 이벤트. */
  async function settlingEvent() {
    const eid = await eventWithMembers()
    await events.startSettlement(
      eid,
      planSettlement([{ amount: 30000, payerId: 'A', shares: { A: 10000, B: 10000, C: 10000 }, status: 'active' }], pairwiseSettlement),
    )
    const [b, c] = await transfers.listByEvent(eid)
    return { eid, b, c }
  }

  it('markSent는 pending을 sent로 바꾸고 sentAt을 기록한다', async () => {
    const { eid, b } = await settlingEvent()
    await transfers.markSent(eid, b.id)
    expect(stored(`events/${eid}/transfers/${b.id}`)).toMatchObject({ status: 'sent', amount: 10000 })
    expect(stored(`events/${eid}/transfers/${b.id}`)?.sentAt).toBeDefined()
  })

  it('confirm은 sent가 아닌 송금이면 TransferNotSentError를 던지고 아무것도 바꾸지 않는다', async () => {
    const { eid, b } = await settlingEvent()
    await expect(transfers.confirm(eid, b.id)).rejects.toBeInstanceOf(TransferNotSentError)
    expect(stored(`events/${eid}/transfers/${b.id}`)).toMatchObject({ status: 'pending' })
    expect(stored(`events/${eid}`)).toMatchObject({ status: 'settling', pendingCount: 2 })
  })

  it('confirm은 같은 트랜잭션에서 pendingCount를 1 줄이고, 0이 되면 settled로 바꾼다', async () => {
    const { eid, b, c } = await settlingEvent()

    await transfers.markSent(eid, b.id)
    await transfers.confirm(eid, b.id)
    expect(stored(`events/${eid}/transfers/${b.id}`)).toMatchObject({ status: 'confirmed' })
    expect(stored(`events/${eid}`)).toMatchObject({ status: 'settling', pendingCount: 1, lastConfirmedTransferId: b.id })
    expect(stored(`events/${eid}`)?.settledAt).toBeNull()

    await transfers.markSent(eid, c.id)
    await transfers.confirm(eid, c.id)
    expect(stored(`events/${eid}`)).toMatchObject({ status: 'settled', pendingCount: 0, lastConfirmedTransferId: c.id })
    expect(stored(`events/${eid}`)?.settledAt).not.toBeNull()
    expect((await events.findById(eid))?.status).toBe('settled')
  })
})

describe('저장소 협력: 화면 흐름 전체', () => {
  it('이벤트 생성 → 가입 → 차수와 지출 → 정산 시작 → 송금 확인 → 완료 (SPEC 예시 2)', async () => {
    const eid = await eventWithMembers()
    const add = async (title: string, order: number, ids: string[], payerId: string, amount: number, shares: Record<string, number>) => {
      await rounds.addRound(eid, { title, order, participantIds: ids, createdBy: payerId })
      const round = (await rounds.listWithExpenses(eid)).find((r) => r.order === order)!
      await rounds.addExpense(eid, round.id, { title, amount, payerId, splitType: 'equal', shares, createdBy: payerId })
    }
    await add('1차 점심', 1, ['A', 'B', 'C'], 'A', 30000, { A: 10000, B: 10000, C: 10000 })
    await add('2차 카페', 2, ['A', 'B', 'C'], 'B', 15000, { A: 5000, B: 5000, C: 5000 })
    await add('3차', 3, ['A', 'B'], 'A', 20000, { A: 10000, B: 10000 })

    // StartSettlementSection과 같은 순서: 저장소에서 지출을 읽어 도메인으로 계산하고 저장소로 저장한다.
    const expenses = (await rounds.listWithExpenses(eid)).flatMap((r) => r.expenses)
    await events.startSettlement(eid, planSettlement(expenses, pairwiseSettlement))

    const list = await transfers.listByEvent(eid)
    expect(list.map((t) => `${t.fromUid}→${t.toUid} ${t.amount}`)).toEqual(['B→A 15000', 'C→A 10000', 'C→B 5000'])

    for (const t of list) {
      await transfers.markSent(eid, t.id)
      await transfers.confirm(eid, t.id)
    }
    expect(await events.findById(eid)).toMatchObject({ status: 'settled' })
    expect((await events.findByMember('C')).map((e) => e.status)).toEqual(['settled'])
  })

  it('[Facade] 정산 서비스 창구가 실제 저장소 구현체를 하위 객체로 써서 정산을 시작한다 (SPEC 예시 2, 횟수 줄이기)', async () => {
    const eid = await eventWithMembers()
    const add = async (title: string, order: number, ids: string[], payerId: string, amount: number, shares: Record<string, number>) => {
      await rounds.addRound(eid, { title, order, participantIds: ids, createdBy: payerId })
      const round = (await rounds.listWithExpenses(eid)).find((r) => r.order === order)!
      await rounds.addExpense(eid, round.id, { title, amount, payerId, splitType: 'equal', shares, createdBy: payerId })
    }
    await add('1차 점심', 1, ['A', 'B', 'C'], 'A', 30000, { A: 10000, B: 10000, C: 10000 })
    await add('2차 카페', 2, ['A', 'B', 'C'], 'B', 15000, { A: 5000, B: 5000, C: 5000 })
    await add('3차', 3, ['A', 'B'], 'A', 20000, { A: 10000, B: 10000 })

    const service = new SettlementService({ rounds, members, events, strategies: strategyFactory })
    await service.startSettlement(eid, 'reduced')

    expect((await transfers.listByEvent(eid)).map((t) => `${t.fromUid}→${t.toUid} ${t.amount} ${t.status}`)).toEqual([
      'B→A 10000 pending',
      'C→A 15000 pending',
    ])
    expect(stored(`events/${eid}`)).toMatchObject({ status: 'settling', settlementMode: 'reduced', pendingCount: 2 })
  })
})

describe('실시간 구독: onSnapshot → 저장소 watch → Store → 구독자 (Observer)', () => {
  /** 송금 2건(B→A, C→A)으로 정산을 시작한 이벤트. */
  async function settlingEvent() {
    const eid = await eventWithMembers()
    await events.startSettlement(
      eid,
      planSettlement([{ amount: 30000, payerId: 'A', shares: { A: 10000, B: 10000, C: 10000 }, status: 'active' }], pairwiseSettlement),
    )
    return eid
  }

  it('다른 멤버가 송금 완료를 표시하면 송금 Store 구독자가 새 목록을 받는다', async () => {
    const eid = await settlingEvent()
    const store = new SnapshotStore(transfers.watchByEvent(eid))
    const seen: string[][] = []
    store.subscribe((s) => {
      if (s.status === 'ready') seen.push(s.data.map((t) => `${t.fromUid}→${t.toUid}:${t.status}`))
    })
    expect(seen.at(-1)).toEqual(['B→A:pending', 'C→A:pending'])

    // 다른 화면(B)에서 저장소로 쓴다. 이 화면은 다시 읽지 않는다.
    const [b] = await transfers.listByEvent(eid)
    await transfers.markSent(eid, b.id)
    expect(seen.at(-1)).toEqual(['B→A:sent', 'C→A:pending'])
  })

  it('마지막 송금이 확인되면 이벤트 Store 구독자가 settled를 받는다', async () => {
    const eid = await settlingEvent()
    const store = new SnapshotStore(events.watchById(eid))
    const statuses: string[] = []
    store.subscribe((s) => {
      if (s.status === 'ready') statuses.push(`${s.data?.status}/${s.data ? 'ok' : 'none'}`)
    })

    for (const t of await transfers.listByEvent(eid)) {
      await transfers.markSent(eid, t.id)
      await transfers.confirm(eid, t.id)
    }
    expect(statuses[0]).toBe('settling/ok')
    expect(statuses.at(-1)).toBe('settled/ok')
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', data: { status: 'settled' } })
  })

  it('없는 이벤트는 null로 알리고, 잘못된 문서는 실패로 알린다', async () => {
    const missing = new SnapshotStore(events.watchById('missing'))
    missing.subscribe(() => {})
    expect(missing.getSnapshot()).toEqual({ status: 'ready', data: null })

    fake.store.set('events/broken', { name: 'x', status: 'deleted' })
    const broken = new SnapshotStore(events.watchById('broken'))
    broken.subscribe(() => {})
    expect(broken.getSnapshot()).toMatchObject({ status: 'error' })
  })

  it('구독자가 모두 떠나면 onSnapshot 구독도 끊긴다', async () => {
    const eid = await settlingEvent()
    const store = new SnapshotStore(transfers.watchByEvent(eid))
    const offA = store.subscribe(() => {})
    const offB = store.subscribe(() => {})
    expect(fake.watcherCount()).toBe(1)
    offA()
    offB()
    expect(fake.watcherCount()).toBe(0)
  })
})
