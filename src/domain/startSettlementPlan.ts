import { settlePairwise, settleReduced } from './settlement'
import { startSettlement } from './status'
import type {
  EventProgress,
  SettlementExpense,
  SettlementMode,
  SettlementTransfer,
} from './types'

const SETTLE_BY_MODE: Record<SettlementMode, (e: readonly SettlementExpense[]) => SettlementTransfer[]> = {
  pairwise: settlePairwise,
  reduced: settleReduced,
}

export interface SettlementPlan extends EventProgress {
  settlementMode: SettlementMode
  /** 같은 batch에서 status pending으로 만들 송금 목록. 건수가 pendingCount다. */
  transfers: SettlementTransfer[]
}

/**
 * 정산 시작 batch에 쓸 내용을 계산한다(SPEC 4절). 취소된 지출은 계산 함수에서 제외된다.
 * 송금이 0건이면 status settled, pendingCount 0으로 바로 끝난다.
 * 이벤트가 open인지는 호출하는 쪽이 확인한다(Rules도 open에서만 허용).
 */
export function planSettlement(
  expenses: readonly SettlementExpense[],
  settlementMode: SettlementMode,
): SettlementPlan {
  const settle = SETTLE_BY_MODE[settlementMode]
  // Firestore에서 읽은 값은 타입이 보장되지 않으므로 런타임에도 확인한다.
  if (!settle) throw new Error(`알 수 없는 정산 방식입니다: ${String(settlementMode)}`)
  const transfers = settle(expenses)
  return { settlementMode, transfers, ...startSettlement('open', transfers.length) }
}
