import { startSettlement } from './status'
import type { SettlementStrategy } from './strategies'
import type { EventProgress, SettlementExpense, SettlementMode, SettlementTransfer } from './types'

export interface SettlementPlan extends EventProgress {
  settlementMode: SettlementMode
  /** 같은 batch에서 status pending으로 만들 송금 목록. 건수가 pendingCount다. */
  transfers: SettlementTransfer[]
}

/**
 * [Pattern: Strategy] Context: 고른 정산 전략으로 송금 목록을 만들고 정산 시작 batch에 쓸 내용을 계산한다(SPEC 4절).
 * 취소된 지출은 전략의 계산에서 제외된다. 송금이 0건이면 status settled, pendingCount 0으로 바로 끝난다.
 * 이벤트가 open인지는 호출하는 쪽이 확인한다(Rules도 open에서만 허용).
 */
export function planSettlement(
  expenses: readonly SettlementExpense[],
  strategy: SettlementStrategy,
): SettlementPlan {
  // 타입 밖에서 잘못된 값이 들어오면(예: 저장된 문자열을 그대로 넘김) 계산하지 않는다.
  if (typeof strategy?.settle !== 'function') {
    throw new Error(`알 수 없는 정산 방식입니다: ${String((strategy as { mode?: unknown })?.mode ?? strategy)}`)
  }
  const transfers = strategy.settle(expenses)
  return { settlementMode: strategy.mode, transfers, ...startSettlement('open', transfers.length) }
}
