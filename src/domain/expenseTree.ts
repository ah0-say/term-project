import type { Shares } from './types'

// 지출(잎), 차수, 이벤트(묶음)를 같은 인터페이스로 다룬다. 호출하는 쪽은 잎인지 묶음인지 모른 채 합계를 묻는다.

// [Pattern: Composite] Component: 지출 하나든 차수든 이벤트든 같은 방식으로 합계와 분담액을 답한다.
export interface ExpenseComponent {
  /** status가 active인 지출 금액의 합(원). 취소한 지출은 0. */
  total(): number
  /** 사람별 분담액의 합(원). active 지출만 센다. */
  shares(): Shares
}
