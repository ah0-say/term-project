import type { EventRepository, MemberRepository, RoundRepository, RoundWithExpenses } from '../domain/repositories'
import { planSettlement } from '../domain/startSettlementPlan'
import type { StrategyFactory } from '../domain/strategyFactory'
import type { ExpenseInfo, SettlementExpense, SettlementMode } from '../domain/types'

// 정산 서비스 창구(SPEC 6절 Facade). 화면은 정산을 시작할 때 이 창구 하나만 부른다.
// 지출 읽기, 저장된 지출 검사, 정산 전략 생성, 송금 계획 계산, 저장은 창구 뒤의 하위 객체들이 맡는다.

// [Pattern: Facade] Facade 인터페이스: 정산 시작에 필요한 여러 하위 객체를 하나의 API로 묶는다.
export interface SettlementFacade {
  /** 고를 수 있는 정산 방식. 화면의 선택지 목록이다. */
  readonly settlementModes: readonly SettlementMode[]
  /**
   * 정산을 시작할 수 없는 이유. 시작할 수 있으면 null.
   * 화면은 버튼을 막고 이 문구를 보여 주며, startSettlement도 같은 규칙으로 거부한다.
   */
  startBlocker(rounds: readonly RoundWithExpenses[], memberCount: number): string | null
  /**
   * 이벤트의 지출을 읽어 검사하고, 고른 방식으로 송금 계획을 세워 한 번에 저장한다(SPEC 4절).
   * 화면에 그대로 보여 줄 수 있는 문제는 SettlementInputError로, 저장소 오류는 원래 오류 그대로 던진다.
   */
  startSettlement(eid: string, mode: SettlementMode): Promise<void>
}

/** 화면에 message를 그대로 보여 줄 수 있는 정산 시작 오류. 아무것도 저장되지 않은 상태다. */
export class SettlementInputError extends Error {}

export const NOT_ENOUGH_MEMBERS = '멤버가 2명 이상이어야 정산할 수 있어요.'
export const NO_ACTIVE_EXPENSE = '지출을 추가하면 정산을 시작할 수 있어요.'

/** writeBatch는 한 번에 500건까지라서 events 1건을 포함해 여유를 두고 제한한다. */
export const MAX_TRANSFERS = 400

/**
 * 저장된 지출은 Rules가 shares 합계와 정수 여부를 검사하지 못하므로 계산 전에 검사한다.
 * 타입(문자열, 상태 값)은 ExpenseDocAdapter가 이미 정리했다.
 */
function toSettlementExpense(expense: ExpenseInfo): SettlementExpense {
  const { amount, payerId, shares, status } = expense
  const values = Object.values(shares)
  if (!Number.isSafeInteger(amount) || values.some((v) => !Number.isSafeInteger(v) || v < 0)) {
    throw new SettlementInputError('금액 형식이 올바르지 않은 지출이 있어 정산을 시작할 수 없습니다.')
  }
  const sum = values.reduce((a, b) => a + b, 0)
  if (status === 'active' && sum !== amount) {
    throw new SettlementInputError('분담 합계가 총액과 다른 지출이 있어 정산을 시작할 수 없습니다.')
  }
  return { amount, payerId, shares, status }
}

/** Facade 뒤의 하위 객체들. 조립 지점(src/services/services.ts)이 넘겨준다. */
export interface SettlementSubsystems {
  rounds: RoundRepository
  members: MemberRepository
  events: EventRepository
  strategies: StrategyFactory
}

// [Pattern: Facade] Facade: 화면 대신 하위 객체들을 정해진 순서로 부른다.
// 지출·멤버 읽기(RoundRepository, MemberRepository) → 시작 조건(startBlocker) → 검사(toSettlementExpense) → 전략 생성(StrategyFactory)
// → 송금 계획(planSettlement) → 건수 제한 → 저장(EventRepository).
export class SettlementService implements SettlementFacade {
  private readonly sub: SettlementSubsystems

  constructor(sub: SettlementSubsystems) {
    this.sub = sub
  }

  get settlementModes(): readonly SettlementMode[] {
    return this.sub.strategies.settlementModes
  }

  startBlocker(rounds: readonly RoundWithExpenses[], memberCount: number): string | null {
    if (memberCount < 2) return NOT_ENOUGH_MEMBERS
    const hasActive = rounds.some((round) => round.expenses.some((expense) => expense.status === 'active'))
    return hasActive ? null : NO_ACTIVE_EXPENSE
  }

  async startSettlement(eid: string, mode: SettlementMode): Promise<void> {
    // [Pattern: Facade] Subsystem: 저장소(Repository)에서 지출과 멤버를 읽는다.
    const [rounds, members] = await Promise.all([
      this.sub.rounds.listWithExpenses(eid),
      this.sub.members.listByEvent(eid),
    ])
    // 화면을 거치지 않은 호출도 같은 조건으로 막는다. Rules는 0건 직행을 막지 못하므로(SPEC 5절 한계) 이 계층에서 막는다.
    const blocker = this.startBlocker(rounds, members.length)
    if (blocker) throw new SettlementInputError(blocker)
    const expenses = rounds.flatMap((round) => round.expenses.map(toSettlementExpense))
    // [Pattern: Facade] Subsystem: Factory가 만든 전략을 Strategy Context(planSettlement)에 넘긴다.
    const plan = planSettlement(expenses, this.sub.strategies.createSettlement(mode))
    if (plan.transfers.length > MAX_TRANSFERS) {
      throw new SettlementInputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.')
    }
    // [Pattern: Facade] Subsystem: 이벤트 갱신과 송금 생성은 EventRepository가 한 번의 batch로 저장한다.
    await this.sub.events.startSettlement(eid, plan)
  }
}
