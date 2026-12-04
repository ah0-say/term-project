import type { SettlementMode } from '../domain/types'

// 정산 서비스 창구(SPEC 6절 Facade). 화면은 정산을 시작할 때 이 창구 하나만 부른다.
// 지출 읽기, 저장된 지출 검사, 정산 전략 생성, 송금 계획 계산, 저장은 창구 뒤의 하위 객체들이 맡는다.

// [Pattern: Facade] Facade 인터페이스: 정산 시작에 필요한 여러 하위 객체를 하나의 API로 묶는다.
export interface SettlementFacade {
  /** 고를 수 있는 정산 방식. 화면의 선택지 목록이다. */
  readonly settlementModes: readonly SettlementMode[]
  /**
   * 이벤트의 지출을 읽어 검사하고, 고른 방식으로 송금 계획을 세워 한 번에 저장한다(SPEC 4절).
   * 화면에 그대로 보여 줄 수 있는 문제는 SettlementInputError로, 저장소 오류는 원래 오류 그대로 던진다.
   */
  startSettlement(eid: string, mode: SettlementMode): Promise<void>
}

/** 화면에 message를 그대로 보여 줄 수 있는 정산 시작 오류. 아무것도 저장되지 않은 상태다. */
export class SettlementInputError extends Error {}
