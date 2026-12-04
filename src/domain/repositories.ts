import type { SettlementPlan } from './startSettlementPlan'
import type {
  EventInfo,
  ExpenseInfo,
  MemberInfo,
  RoundInfo,
  Shares,
  SplitType,
  TransferInfo,
} from './types'

// 저장소 인터페이스. 화면은 이 인터페이스만 알고, Firestore를 쓰는지는 모른다.
// 구현체는 src/data/firestoreRepositories.ts, 화면에 넘기는 인스턴스는 src/data/repositories.ts에 있다.
// 저장소가 거절하면(Rules의 permission-denied 등) 원래 오류를 그대로 던진다. 화면은 지금처럼 오류 코드로 문구를 고른다.

export interface NewEvent {
  name: string
  ownerId: string
  ownerName: string
  inviteCode: string
}

export interface NewMember {
  uid: string
  displayName: string
  inviteCode: string
}

export interface NewRound {
  title: string
  order: number
  participantIds: readonly string[]
  createdBy: string
}

export interface NewExpense {
  title: string
  amount: number
  payerId: string
  splitType: SplitType
  shares: Shares
  createdBy: string
}

export type RoundWithExpenses = RoundInfo & { expenses: ExpenseInfo[] }

/**
 * 실시간 구독. 지금 값과 이후 바뀐 값을 next로 계속 받고, 실패하면 fail을 한 번 받는다.
 * 돌려준 함수를 부르면 구독을 끊는다.
 */
export type Watch<T> = (next: (data: T) => void, fail: (error: unknown) => void) => () => void

/** 받는 사람이 확인하려는 송금이 아직 sent가 아닐 때 던진다. */
export class TransferNotSentError extends Error {
  constructor() {
    super('보낸 사람이 아직 송금 완료를 표시하지 않았습니다.')
  }
}

// [Pattern: Repository] Repository 인터페이스: 이벤트 저장소
export interface EventRepository {
  /** 없으면 null. */
  findById(eid: string): Promise<EventInfo | null>
  /** findById의 실시간 버전. 없으면 null. */
  watchById(eid: string): Watch<EventInfo | null>
  /** uid가 멤버인 이벤트 목록. 순서는 보장하지 않는다. */
  findByMember(uid: string): Promise<EventInfo[]>
  /** 이벤트와 방장 멤버 문서를 한 번에 만들고 새 이벤트 id를 돌려준다. */
  createWithOwner(input: NewEvent): Promise<string>
  /** 정산 시작(SPEC 4절). 0건이면 settled, 아니면 settling과 transfers 생성을 한 번에 저장한다. */
  startSettlement(eid: string, plan: SettlementPlan): Promise<void>
}

// [Pattern: Repository] Repository 인터페이스: 멤버 저장소
export interface MemberRepository {
  /** 가입 순서대로. */
  listByEvent(eid: string): Promise<MemberInfo[]>
  isMember(eid: string, uid: string): Promise<boolean>
  join(eid: string, input: NewMember): Promise<void>
}

// [Pattern: Repository] Repository 인터페이스: 차수와 지출 저장소
export interface RoundRepository {
  /** 차수는 order 순, 지출은 생성 순. */
  listWithExpenses(eid: string): Promise<RoundWithExpenses[]>
  addRound(eid: string, input: NewRound): Promise<void>
  /** 지출은 status active로 만들고 새 지출 id를 돌려준다(Command undo가 쓴다). */
  addExpense(eid: string, rid: string, input: NewExpense): Promise<string>
  cancelExpense(eid: string, rid: string, xid: string): Promise<void>
  /** 취소한 지출을 active로 복구한다(SPEC 4절, 이벤트가 open일 때만 Rules가 허용). */
  restoreExpense(eid: string, rid: string, xid: string): Promise<void>
}

// [Pattern: Repository] Repository 인터페이스: 송금 저장소
export interface TransferRepository {
  /** (fromUid, toUid) 순으로 정렬해 돌려준다. */
  listByEvent(eid: string): Promise<TransferInfo[]>
  /** listByEvent의 실시간 버전. 같은 순서로 정렬해 돌려준다. */
  watchByEvent(eid: string): Watch<TransferInfo[]>
  /** 보내는 사람: pending → sent. */
  markSent(eid: string, tid: string): Promise<void>
  /**
   * 받는 사람: sent → confirmed. 같은 트랜잭션에서 이벤트 pendingCount를 1 줄이고,
   * 0이 되면 settled로 바꾼다(SPEC 4절). 송금이 sent가 아니면 TransferNotSentError.
   */
  confirm(eid: string, tid: string): Promise<void>
}
