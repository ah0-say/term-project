import type { DocumentData, DocumentSnapshot } from 'firebase/firestore'
import type {
  EventInfo,
  EventStatus,
  ExpenseInfo,
  ExpenseStatus,
  MemberInfo,
  MemberRole,
  RoundInfo,
  Shares,
  SplitType,
  TransferInfo,
  TransferStatus,
} from '../domain/types'

// [Pattern:Adapter] Adaptee: Firestore 문서 스냅샷. id와 data()만 쓴다(실제 DocumentSnapshot이 이 모양이다).
export type FirestoreDoc = Pick<DocumentSnapshot, 'id' | 'data'>

const EVENT_STATUSES: readonly EventStatus[] = ['open', 'settling', 'settled']

/** 문서 모양이 도메인이 허용하지 않는 값일 때 던진다. */
export class InvalidDocumentError extends Error {}

/** 문서가 없으면(data()가 undefined) 변환할 수 없다. */
function dataOf(doc: FirestoreDoc): DocumentData {
  const data = doc.data()
  if (data === undefined) throw new InvalidDocumentError(`문서가 없습니다: ${doc.id}`)
  return data
}

// [Pattern:Adapter] Adapter: Firestore 이벤트 문서를 EventInfo로 바꾼다.
export class EventDocAdapter implements EventInfo {
  readonly id: string
  readonly name: string
  readonly status: EventStatus
  readonly ownerId: string
  readonly inviteCode: string
  readonly createdAtMs: number

  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    // 화면이 status로 문구와 동작을 정하므로 모르는 값은 그대로 통과시키지 않는다.
    if (!EVENT_STATUSES.includes(data.status)) {
      throw new InvalidDocumentError(`알 수 없는 이벤트 상태입니다: ${String(data.status)}`)
    }
    this.id = doc.id
    this.name = String(data.name ?? '')
    this.status = data.status as EventStatus
    this.ownerId = String(data.ownerId ?? '')
    this.inviteCode = String(data.inviteCode ?? '')
    // serverTimestamp()가 아직 반영되지 않은 로컬 문서는 createdAt이 null이다.
    this.createdAtMs = data.createdAt?.toMillis?.() ?? 0
  }
}

// [Pattern:Adapter] Adapter: Firestore 멤버 문서를 MemberInfo로 바꾼다.
export class MemberDocAdapter implements MemberInfo {
  readonly uid: string
  readonly displayName: string
  readonly role: MemberRole

  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    this.uid = doc.id
    this.displayName = String(data.displayName ?? '이름 없음')
    // owner가 아닌 값은 모두 일반 멤버로 본다(권한을 넓히는 쪽으로 해석하지 않는다).
    this.role = data.role === 'owner' ? 'owner' : 'member'
  }
}

// [Pattern:Adapter] Adapter: Firestore 차수 문서를 RoundInfo로 바꾼다.
export class RoundDocAdapter implements RoundInfo {
  readonly id: string
  readonly title: string
  readonly order: number
  readonly participantIds: readonly string[]

  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    this.id = doc.id
    this.title = String(data.title ?? '')
    this.order = Number(data.order ?? 0)
    this.participantIds = Array.isArray(data.participantIds)
      ? data.participantIds.filter((uid: unknown): uid is string => typeof uid === 'string')
      : []
  }
}

// [Pattern:Adapter] Adapter: Firestore 지출 문서를 ExpenseInfo로 바꾼다.
export class ExpenseDocAdapter implements ExpenseInfo {
  readonly id: string
  readonly title: string
  readonly amount: number
  readonly payerId: string
  readonly splitType: SplitType
  readonly shares: Shares
  readonly status: ExpenseStatus
  readonly createdBy: string

  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    this.id = doc.id
    this.title = String(data.title ?? '')
    this.amount = Number(data.amount ?? 0)
    this.payerId = String(data.payerId ?? '')
    this.splitType = data.splitType === 'custom' ? 'custom' : 'equal'
    this.shares = toShares(data.shares)
    this.status = data.status === 'cancelled' ? 'cancelled' : 'active'
    this.createdBy = String(data.createdBy ?? '')
  }
}

const TRANSFER_STATUSES: readonly TransferStatus[] = ['pending', 'sent', 'confirmed']

// [Pattern:Adapter] Adapter: Firestore 송금 문서를 TransferInfo로 바꾼다.
export class TransferDocAdapter implements TransferInfo {
  readonly id: string
  readonly fromUid: string
  readonly toUid: string
  readonly amount: number
  readonly status: TransferStatus

  constructor(doc: FirestoreDoc) {
    const data = dataOf(doc)
    // 화면이 status로 송금 완료와 받았어요 버튼을 정하므로 모르는 값은 통과시키지 않는다.
    if (!TRANSFER_STATUSES.includes(data.status)) {
      throw new InvalidDocumentError(`알 수 없는 송금 상태입니다: ${String(data.status)}`)
    }
    this.id = doc.id
    this.fromUid = String(data.fromUid ?? '')
    this.toUid = String(data.toUid ?? '')
    this.amount = Number(data.amount ?? 0)
    this.status = data.status as TransferStatus
  }
}

/** shares 맵에서 숫자 값만 남긴다. 맵이 아니면 빈 객체. */
function toShares(raw: unknown): Shares {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const shares: Shares = {}
  for (const [uid, value] of Object.entries(raw)) {
    if (typeof value === 'number') shares[uid] = value
  }
  return shares
}
