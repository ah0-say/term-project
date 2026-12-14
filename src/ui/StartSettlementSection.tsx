import { useState } from 'react'
import type { RoundWithExpenses } from '../domain/repositories'
import type { SettlementMode } from '../domain/types'
import { settlementService } from '../services/services'
import { SettlementInputError } from '../services/settlementService'

// 정산 시작 화면. 지출 읽기, 검사, 계산, 저장은 정산 서비스 창구(Facade)가 맡고, 이 컴포넌트는 입력과 문구만 다룬다.
// 정산 시작(SPEC 4절): events 갱신과 transfers 생성은 EventRepository가 한 번의 writeBatch로 처리한다.

const MODE_LABEL: Record<SettlementMode, string> = {
  pairwise: '기본 정산 (쌍별 상계)',
  reduced: '송금 횟수 줄이기 (근사)',
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

type Props = {
  eid: string
  /** 차수 영역이 읽은 차수와 지출. 아직 읽지 않았으면 null. */
  rounds: RoundWithExpenses[] | null
  memberCount: number
}

export default function StartSettlementSection({ eid, rounds, memberCount }: Props) {
  // [Pattern: Facade] Client: 시작 조건도 창구에 묻는다. startSettlement가 같은 규칙으로 한 번 더 거부한다.
  const blocker = rounds === null ? null : settlementService.startBlocker(rounds, memberCount)
  const canStart = rounds !== null && blocker === null
  const [confirming, setConfirming] = useState(false)
  // 폼에는 고른 정산 방식 값(settlementMode)만 둔다.
  const [mode, setMode] = useState<SettlementMode>(settlementService.settlementModes[0])
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleStart() {
    if (starting) return
    setStarting(true)
    setError(null)
    try {
      // [Pattern: Facade] Client: 창구 하나만 부른다. 저장소, 전략 Factory, 송금 계획 계산은 모른다.
      await settlementService.startSettlement(eid, mode)
      // 화면 갱신은 이벤트 Store가 알린다(status가 바뀌면 이 영역이 사라진다).
      setConfirming(false)
    } catch (err) {
      console.error(err)
      if (err instanceof SettlementInputError) {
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
      {!confirming || !canStart ? (
        <>
          <button type="button" onClick={() => setConfirming(true)} disabled={!canStart}>
            정산 시작
          </button>
          {blocker && <p className="muted">{blocker}</p>}
        </>
      ) : (
        <div>
          <p>
            정산을 시작하면 더 이상 차수와 지출을 수정할 수 없고, 되돌릴 수 없습니다. 시작할까요?
          </p>
          <fieldset disabled={starting}>
            <legend>정산 방식</legend>
            {settlementService.settlementModes.map((m) => (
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
