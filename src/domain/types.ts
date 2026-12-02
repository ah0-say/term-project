/** 금액은 모두 원 단위 정수다. */
export type Shares = Record<string, number>

export type ExpenseStatus = 'active' | 'cancelled'

export type EventStatus = 'open' | 'settling' | 'settled'

export type TransferStatus = 'pending' | 'sent' | 'confirmed'

/** pairwise: 쌍별 상계, reduced: 송금 횟수 줄이기(근사). */
export type SettlementMode = 'pairwise' | 'reduced'

/** 이벤트의 정산 진행 상태. pendingCount는 아직 confirmed가 아닌 송금 건수다. */
export interface EventProgress {
  status: EventStatus
  pendingCount: number
}

/** 정산 계산에 필요한 지출 필드만 담는다. */
export interface SettlementExpense {
  amount: number
  payerId: string
  shares: Shares
  status: ExpenseStatus
}

export type MemberRole = 'owner' | 'member'

export type SplitType = 'equal' | 'custom'

// 아래 네 인터페이스는 화면과 계산이 아는 도메인 모양이다. 저장 형식(Firestore 문서)은 모른다.
// src/data의 Adapter 클래스가 Firestore 문서를 이 모양으로 바꿔 준다.

// [Pattern:Adapter] Target: 이벤트 도메인 인터페이스
export interface EventInfo {
  readonly id: string
  readonly name: string
  readonly status: EventStatus
  readonly ownerId: string
  readonly inviteCode: string
  /** 생성 시각(밀리초). 서버 시간이 아직 없으면 0. */
  readonly createdAtMs: number
}

// [Pattern:Adapter] Target: 멤버 도메인 인터페이스
export interface MemberInfo {
  readonly uid: string
  readonly displayName: string
  readonly role: MemberRole
}

// [Pattern:Adapter] Target: 차수 도메인 인터페이스
export interface RoundInfo {
  readonly id: string
  readonly title: string
  readonly order: number
  readonly participantIds: readonly string[]
}

// [Pattern:Adapter] Target: 지출 도메인 인터페이스
export interface ExpenseInfo {
  readonly id: string
  readonly title: string
  readonly amount: number
  readonly payerId: string
  readonly splitType: SplitType
  readonly shares: Shares
  readonly status: ExpenseStatus
  readonly createdBy: string
}

// [Pattern:Adapter] Target: 송금 도메인 인터페이스
export interface TransferInfo {
  readonly id: string
  readonly fromUid: string
  readonly toUid: string
  readonly amount: number
  readonly status: TransferStatus
}

/** fromUid가 toUid에게 amount원을 보낸다. */
export interface SettlementTransfer {
  fromUid: string
  toUid: string
  amount: number
}
