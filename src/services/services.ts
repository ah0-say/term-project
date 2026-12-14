import { eventRepository, memberRepository, roundRepository } from '../data/repositories'
import { strategyFactory } from '../domain/strategyFactory'
import { SettlementService, type SettlementFacade } from './settlementService'

// 화면이 쓰는 서비스 창구 인스턴스. 타입은 Facade 인터페이스라서 화면은 뒤의 하위 객체를 모른다.
// [Pattern: Facade] 조립 지점: 하위 객체(저장소, 전략 Factory)를 넘겨 Facade를 만든다.
export const settlementService: SettlementFacade = new SettlementService({
  rounds: roundRepository,
  members: memberRepository,
  events: eventRepository,
  strategies: strategyFactory,
})
