import type { SettlementExpense, SettlementMode, SettlementTransfer, Shares, SplitType } from './types'

// 분할 방식과 정산 방식을 같은 모양의 객체로 다룬다. 화면은 사용자가 고른 전략 객체를 바꿔 끼우기만 한다.

// [Pattern: Strategy] Strategy 인터페이스: 지출 분할 방식
export interface SplitStrategy {
  /** 지출 문서의 splitType으로 저장하는 값. */
  readonly type: SplitType
  /** 사람별 분담액 입력칸이 필요한지. */
  readonly needsShareInputs: boolean
  /**
   * 총액을 참여자에게 나눈다. inputs는 분담액 입력칸의 원문(uid → 문자열)이다.
   * 계산할 수 없으면 사용자에게 보여 줄 메시지로 예외를 던진다.
   */
  split(amount: number, participantIds: readonly string[], inputs: Readonly<Record<string, string>>): Shares
}

// [Pattern: Strategy] Strategy 인터페이스: 정산 방식
export interface SettlementStrategy {
  /** 이벤트 문서의 settlementMode로 저장하는 값. */
  readonly mode: SettlementMode
  /** status가 active인 지출로 송금 목록을 만든다. 결과는 (fromUid, toUid) 순. */
  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[]
}
