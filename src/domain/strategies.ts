import { settlePairwise, settleReduced } from './settlement'
import { splitEqual, validateExpenseShares } from './split'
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

// ---------- 분할 전략 ----------

// [Pattern: Strategy] ConcreteStrategy: 균등분할. 나머지는 참여자 목록 앞사람부터 1원씩 더한다(SPEC 3절).
export class EqualSplitStrategy implements SplitStrategy {
  readonly type = 'equal'
  readonly needsShareInputs = false

  split(amount: number, participantIds: readonly string[]): Shares {
    return splitEqual(amount, participantIds)
  }
}

// [Pattern: Strategy] ConcreteStrategy: 직접입력분할. 빈 칸은 0원으로 본다. 합계 검사는 computeShares가 한다.
export class CustomSplitStrategy implements SplitStrategy {
  readonly type = 'custom'
  readonly needsShareInputs = true

  split(_amount: number, participantIds: readonly string[], inputs: Readonly<Record<string, string>>): Shares {
    const shares: Shares = {}
    for (const uid of participantIds) {
      const raw = (inputs[uid] ?? '').trim()
      shares[uid] = raw === '' ? 0 : Number(raw)
    }
    return shares
  }
}

export const equalSplit: SplitStrategy = new EqualSplitStrategy()
export const customSplit: SplitStrategy = new CustomSplitStrategy()
/** 화면에서 고를 수 있는 분할 방식. 첫 번째가 기본값이다. */
export const SPLIT_STRATEGIES: readonly SplitStrategy[] = [equalSplit, customSplit]

export type SharesResult = { ok: true; shares: Shares } | { ok: false; reason: string }

/**
 * [Pattern: Strategy] Context: 고른 분할 전략으로 분담액을 만들고 저장 전 검사까지 한다.
 * 어떤 전략이든 같은 순서(분할 → 키와 합계 검사)를 거친다.
 */
export function computeShares(
  strategy: SplitStrategy,
  amount: number,
  participantIds: readonly string[],
  inputs: Readonly<Record<string, string>> = {},
): SharesResult {
  let shares: Shares
  try {
    shares = strategy.split(amount, participantIds, inputs)
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : '분담액을 계산하지 못했습니다.' }
  }
  // 합계가 총액과 같은지는 Rules로 검사할 수 없으므로 저장 전에 도메인 함수로 막는다.
  const check = validateExpenseShares(amount, shares, participantIds)
  return check.ok ? { ok: true, shares } : check
}

// ---------- 정산 전략 ----------

// [Pattern: Strategy] ConcreteStrategy: 기본 정산(쌍별 상계).
export class PairwiseSettlementStrategy implements SettlementStrategy {
  readonly mode = 'pairwise'

  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[] {
    return settlePairwise(expenses)
  }
}

// [Pattern: Strategy] ConcreteStrategy: 송금 횟수 줄이기(근사). 최소 횟수를 보장하지 않는다.
export class ReducedSettlementStrategy implements SettlementStrategy {
  readonly mode = 'reduced'

  settle(expenses: readonly SettlementExpense[]): SettlementTransfer[] {
    return settleReduced(expenses)
  }
}

export const pairwiseSettlement: SettlementStrategy = new PairwiseSettlementStrategy()
export const reducedSettlement: SettlementStrategy = new ReducedSettlementStrategy()
/** 화면에서 고를 수 있는 정산 방식. 첫 번째가 기본값이다. */
export const SETTLEMENT_STRATEGIES: readonly SettlementStrategy[] = [pairwiseSettlement, reducedSettlement]
