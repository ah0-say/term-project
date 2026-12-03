import { useState } from 'react'
import { eventRepository, roundRepository } from '../data/repositories'
import { planSettlement } from '../domain/startSettlementPlan'
import { strategyFactory } from '../domain/strategyFactory'
import type { ExpenseInfo, SettlementExpense, SettlementMode } from '../domain/types'

// 베이스라인: 화면과 입력 검사를 이 컴포넌트에 모아 둔다.
// 정산 시작(SPEC 4절): events 갱신과 transfers 생성은 EventRepository가 한 번의 writeBatch로 처리한다.

/** writeBatch는 한 번에 500건까지라서 events 1건을 포함해 여유를 두고 제한한다. */
const MAX_TRANSFERS = 400

const MODE_LABEL: Record<SettlementMode, string> = {
  pairwise: '기본 정산 (쌍별 상계)',
  reduced: '송금 횟수 줄이기 (근사)',
}

/** 화면에 그대로 보여 줄 수 있는 입력 오류. */
class InputError extends Error {}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

/**
 * 저장된 지출은 Rules가 shares 합계와 정수 여부를 검사하지 못하므로 계산 전에 검사한다.
 * 타입(문자열, 상태 값)은 ExpenseDocAdapter가 이미 정리했다.
 */
function toSettlementExpense(expense: ExpenseInfo): SettlementExpense {
  const { amount, payerId, shares, status } = expense
  const values = Object.values(shares)
  if (!Number.isSafeInteger(amount) || values.some((v) => !Number.isSafeInteger(v) || v < 0)) {
    throw new InputError('금액 형식이 올바르지 않은 지출이 있어 정산을 시작할 수 없습니다.')
  }
  const sum = values.reduce((a, b) => a + b, 0)
  if (status === 'active' && sum !== amount) {
    throw new InputError('분담 합계가 총액과 다른 지출이 있어 정산을 시작할 수 없습니다.')
  }
  return { amount, payerId, shares, status }
}

type Props = {
  eid: string
  /** 정산 시작이 저장된 뒤 호출한다. 부모가 이벤트를 다시 읽는다. */
  onStarted: () => void
}

export default function StartSettlementSection({ eid, onStarted }: Props) {
  const [confirming, setConfirming] = useState(false)
  // 폼에는 고른 정산 방식 값(settlementMode)만 둔다.
  const [mode, setMode] = useState<SettlementMode>(strategyFactory.settlementModes[0])
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleStart() {
    if (starting) return
    setStarting(true)
    setError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽고 쓴다. Firestore 경로와 batch는 모른다.
      const rounds = await roundRepository.listWithExpenses(eid)
      const expenses = rounds.flatMap((round) => round.expenses.map(toSettlementExpense))
      // [Pattern: Factory] Client: settlementMode로 전략을 만들어 달라고 할 뿐, 어떤 클래스인지 모른다.
      // [Pattern: Strategy] Client: 만들어진 전략을 Context(planSettlement)에 넘긴다.
      const plan = planSettlement(expenses, strategyFactory.createSettlement(mode))
      if (plan.transfers.length > MAX_TRANSFERS) {
        throw new InputError('송금 건수가 너무 많아 한 번에 정산을 시작할 수 없습니다.')
      }
      await eventRepository.startSettlement(eid, plan)
      setConfirming(false)
      onStarted()
    } catch (err) {
      console.error(err)
      if (err instanceof InputError) {
        setError(err.message)
      } else if (errorCode(err) === 'permission-denied') {
        // 방장이 아니거나, 이미 정산이 시작됐거나, 지출을 읽을 권한이 없을 때 거절된다.
        setError('정산을 시작할 수 없습니다. 방장만 진행 중인 이벤트에서 시작할 수 있습니다. 화면을 새로고침해 주세요.')
      } else {
        setError('정산을 시작하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setStarting(false)
    }
  }

  return (
    <section>
      <h2>정산</h2>
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)}>
          정산 시작
        </button>
      ) : (
        <div>
          <p>
            정산을 시작하면 더 이상 차수와 지출을 수정할 수 없고, 되돌릴 수 없습니다. 시작할까요?
          </p>
          <fieldset disabled={starting}>
            <legend>정산 방식</legend>
            {strategyFactory.settlementModes.map((m) => (
              <label key={m}>
                <input
                  type="radio"
                  name="settlementMode"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                />{' '}
                {MODE_LABEL[m]}
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={() => void handleStart()} disabled={starting}>
            {starting ? '시작하는 중…' : '정산 시작 확인'}
          </button>{' '}
          <button type="button" className="link" onClick={() => setConfirming(false)} disabled={starting}>
            취소
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
