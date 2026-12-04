import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import {
  TransferNotSentError,
  type EventRepository,
  type MemberRepository,
  type NewEvent,
  type NewExpense,
  type NewMember,
  type NewRound,
  type RoundRepository,
  type RoundWithExpenses,
  type TransferRepository,
  type Watch,
} from '../domain/repositories'
import type { SettlementPlan } from '../domain/startSettlementPlan'
import { applyTransferConfirmed, canTransitionTransfer } from '../domain/status'
import type { EventInfo, EventStatus, MemberInfo, TransferInfo } from '../domain/types'
import {
  EventDocAdapter,
  ExpenseDocAdapter,
  MemberDocAdapter,
  RoundDocAdapter,
  TransferDocAdapter,
  type FirestoreDoc,
} from './adapters'

// 문서 경로와 필드 이름, batch와 트랜잭션은 리팩터링 전 화면 코드와 같다.
// [Pattern:Adapter] Client: 읽은 문서는 Adapter로 감싸 도메인 객체로 돌려준다(이전에는 화면이 했다).

// [Pattern: Repository] Firestore 구현체: 이벤트 저장소
export class FirestoreEventRepository implements EventRepository {
  private readonly db: Firestore

  constructor(db: Firestore) {
    this.db = db
  }

  async findById(eid: string): Promise<EventInfo | null> {
    const snap = await getDoc(doc(this.db, 'events', eid))
    return snap.exists() ? new EventDocAdapter(snap) : null
  }

  // [Pattern:Observer] onSnapshot 연결: Store가 이 함수로 Firestore 실시간 구독을 연다.
  watchById(eid: string): Watch<EventInfo | null> {
    return (next, fail) =>
      onSnapshot(
        doc(this.db, 'events', eid),
        (snap) => deliver(fail, () => next(snap.exists() ? new EventDocAdapter(snap) : null)),
        fail,
      )
  }

  async findByMember(uid: string): Promise<EventInfo[]> {
    // 내가 멤버인 이벤트: members 컬렉션 그룹에서 uid가 나인 문서를 찾고, 상위 이벤트를 읽는다.
    const memberSnap = await getDocs(query(collectionGroup(this.db, 'members'), where('uid', '==', uid)))
    const events = await Promise.all(
      memberSnap.docs.map(async (memberDoc) => {
        const eventRef = memberDoc.ref.parent.parent
        if (!eventRef) return null
        const eventSnap = await getDoc(eventRef)
        return eventSnap.exists() ? new EventDocAdapter(eventSnap) : null
      }),
    )
    return events.filter((e): e is EventDocAdapter => e !== null)
  }

  async createWithOwner(input: NewEvent): Promise<string> {
    // 이벤트 문서와 방장 멤버 문서를 한 batch로 만든다 (Rules가 같은 batch를 요구).
    const eventRef = doc(collection(this.db, 'events'))
    const batch = writeBatch(this.db)
    batch.set(eventRef, {
      name: input.name,
      ownerId: input.ownerId,
      inviteCode: input.inviteCode,
      status: 'open',
      pendingCount: 0,
      settlementMode: 'pairwise',
      lastConfirmedTransferId: null,
      createdAt: serverTimestamp(),
      settledAt: null,
    })
    batch.set(doc(eventRef, 'members', input.ownerId), {
      uid: input.ownerId,
      displayName: input.ownerName,
      role: 'owner',
      inviteCode: input.inviteCode,
      joinedAt: serverTimestamp(),
    })
    await batch.commit()
    return eventRef.id
  }

  async startSettlement(eid: string, plan: SettlementPlan): Promise<void> {
    const eventRef = doc(this.db, 'events', eid)
    const batch = writeBatch(this.db)
    if (plan.status === 'settled') {
      // 송금이 0건이면 transfers 없이 바로 완료한다(SPEC 4절 0건 직행).
      batch.update(eventRef, {
        status: 'settled',
        settlementMode: plan.settlementMode,
        pendingCount: 0,
        settledAt: serverTimestamp(),
      })
    } else {
      batch.update(eventRef, {
        status: 'settling',
        settlementMode: plan.settlementMode,
        pendingCount: plan.pendingCount,
      })
      for (const t of plan.transfers) {
        batch.set(doc(collection(eventRef, 'transfers')), {
          fromUid: t.fromUid,
          toUid: t.toUid,
          amount: t.amount,
          status: 'pending',
        })
      }
    }
    await batch.commit()
  }
}

// [Pattern: Repository] Firestore 구현체: 멤버 저장소
export class FirestoreMemberRepository implements MemberRepository {
  private readonly db: Firestore

  constructor(db: Firestore) {
    this.db = db
  }

  async listByEvent(eid: string): Promise<MemberInfo[]> {
    const snap = await getDocs(query(collection(this.db, 'events', eid, 'members'), orderBy('joinedAt')))
    return snap.docs.map((m) => new MemberDocAdapter(m))
  }

  async isMember(eid: string, uid: string): Promise<boolean> {
    const snap = await getDoc(doc(this.db, 'events', eid, 'members', uid))
    return snap.exists()
  }

  async join(eid: string, input: NewMember): Promise<void> {
    await setDoc(doc(this.db, 'events', eid, 'members', input.uid), {
      uid: input.uid,
      displayName: input.displayName,
      role: 'member',
      inviteCode: input.inviteCode,
      joinedAt: serverTimestamp(),
    })
  }
}

// [Pattern: Repository] Firestore 구현체: 차수와 지출 저장소
export class FirestoreRoundRepository implements RoundRepository {
  private readonly db: Firestore

  constructor(db: Firestore) {
    this.db = db
  }

  async listWithExpenses(eid: string): Promise<RoundWithExpenses[]> {
    const roundSnap = await getDocs(query(collection(this.db, 'events', eid, 'rounds'), orderBy('order')))
    return Promise.all(
      roundSnap.docs.map(async (r) => {
        const expSnap = await getDocs(
          query(collection(this.db, 'events', eid, 'rounds', r.id, 'expenses'), orderBy('createdAt')),
        )
        return {
          ...new RoundDocAdapter(r),
          expenses: expSnap.docs.map((x) => new ExpenseDocAdapter(x)),
        }
      }),
    )
  }

  async addRound(eid: string, input: NewRound): Promise<void> {
    await addDoc(collection(this.db, 'events', eid, 'rounds'), {
      title: input.title,
      order: input.order,
      participantIds: [...input.participantIds],
      createdBy: input.createdBy,
      createdAt: serverTimestamp(),
    })
  }

  async addExpense(eid: string, rid: string, input: NewExpense): Promise<string> {
    const ref = await addDoc(collection(this.db, 'events', eid, 'rounds', rid, 'expenses'), {
      title: input.title,
      amount: input.amount,
      payerId: input.payerId,
      splitType: input.splitType,
      shares: input.shares,
      status: 'active',
      createdBy: input.createdBy,
      createdAt: serverTimestamp(),
    })
    return ref.id
  }

  async cancelExpense(eid: string, rid: string, xid: string): Promise<void> {
    await updateDoc(doc(this.db, 'events', eid, 'rounds', rid, 'expenses', xid), { status: 'cancelled' })
  }

  async restoreExpense(eid: string, rid: string, xid: string): Promise<void> {
    await updateDoc(doc(this.db, 'events', eid, 'rounds', rid, 'expenses', xid), { status: 'active' })
  }
}

// [Pattern: Repository] Firestore 구현체: 송금 저장소
export class FirestoreTransferRepository implements TransferRepository {
  private readonly db: Firestore

  constructor(db: Firestore) {
    this.db = db
  }

  async listByEvent(eid: string): Promise<TransferInfo[]> {
    const snap = await getDocs(collection(this.db, 'events', eid, 'transfers'))
    return toSortedTransfers(snap.docs)
  }

  // [Pattern:Observer] onSnapshot 연결: Store가 이 함수로 Firestore 실시간 구독을 연다.
  watchByEvent(eid: string): Watch<TransferInfo[]> {
    return (next, fail) =>
      onSnapshot(
        collection(this.db, 'events', eid, 'transfers'),
        (snap) => deliver(fail, () => next(toSortedTransfers(snap.docs))),
        fail,
      )
  }

  async markSent(eid: string, tid: string): Promise<void> {
    await updateDoc(doc(this.db, 'events', eid, 'transfers', tid), {
      status: 'sent',
      sentAt: serverTimestamp(),
    })
  }

  // 같은 트랜잭션에서 events.pendingCount를 1 줄이고 lastConfirmedTransferId를 기록하며,
  // 0이 되면 settled와 settledAt을 함께 쓴다. 동시에 다른 송금이 확인돼도 트랜잭션이 다시 읽으므로 건수가 어긋나지 않는다.
  async confirm(eid: string, tid: string): Promise<void> {
    const eventRef = doc(this.db, 'events', eid)
    const transferRef = doc(eventRef, 'transfers', tid)
    await runTransaction(this.db, async (tx) => {
      const [eventSnap, transferSnap] = await Promise.all([tx.get(eventRef), tx.get(transferRef)])
      // [Pattern: State] Client: sent에서 confirmed로 갈 수 있는지는 송금 상태 객체가 판단한다.
      if (!canTransitionTransfer(transferSnap.data()?.status, 'confirmed')) {
        throw new TransferNotSentError()
      }
      // increment 대신 읽은 값에서 1을 뺀 값을 직접 쓴다.
      const next = applyTransferConfirmed({
        status: eventSnap.data()?.status as EventStatus,
        pendingCount: Number(eventSnap.data()?.pendingCount),
      })
      tx.update(transferRef, { status: 'confirmed', confirmedAt: serverTimestamp() })
      tx.update(
        eventRef,
        next.status === 'settled'
          ? {
              pendingCount: next.pendingCount,
              status: 'settled',
              settledAt: serverTimestamp(),
              lastConfirmedTransferId: tid,
            }
          : { pendingCount: next.pendingCount, lastConfirmedTransferId: tid },
      )
    })
  }
}

/** 송금 문서를 도메인 객체로 바꾸고 표시 순서를 고정한다: (fromUid, toUid) 순. */
function toSortedTransfers(docs: readonly FirestoreDoc[]): TransferInfo[] {
  const list = docs.map((d) => new TransferDocAdapter(d))
  list.sort((a, b) => (a.fromUid + a.toUid < b.fromUid + b.toUid ? -1 : 1))
  return list
}

/** 스냅샷 콜백 안에서 Adapter가 잘못된 문서를 거부하면, 앱이 죽지 않고 구독자에게 실패로 알린다. */
function deliver(fail: (error: unknown) => void, run: () => void): void {
  try {
    run()
  } catch (err) {
    fail(err)
  }
}
