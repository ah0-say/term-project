import { useCallback, useEffect, useState } from 'react'
import { transferRepository } from '../data/repositories'
import { TransferNotSentError } from '../domain/repositories'
import { transferStateOf } from '../domain/states'
import type { TransferInfo, TransferStatus } from '../domain/types'

// 베이스라인: 화면을 이 컴포넌트에 모아 둔다. 저장은 TransferRepository가 한다.

type Transfer = TransferInfo

type Props = {
  eid: string
  /** 로그인한 사용자 uid. */
  me: string
  members: { uid: string; displayName: string }[]
  /** 송금 확인으로 이벤트의 pendingCount나 status가 바뀐 뒤 호출한다. 부모가 이벤트를 다시 읽는다. */
  onEventChanged: () => void
  /** 완료(settled)된 이벤트는 읽기 전용이라 송금 완료와 받았어요 동작을 숨긴다. */
  readOnly?: boolean
}

const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = {
  pending: '송금 전',
  sent: '송금함 (받는 사람 확인 대기)',
  confirmed: '받음 확인 완료',
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

function formatWon(amount: number): string {
  return `${amount.toLocaleString('ko-KR')}원`
}

export default function TransferSection({ eid, me, members, onEventChanged, readOnly = false }: Props) {
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  // 저장 중인 송금 id와 저장 실패 메시지.
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // 기본은 내 항목만 보이고, 토글하면 이벤트 전체 정산표를 보여 준다.
  const [showAll, setShowAll] = useState(false)

  const loadTransfers = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽고 쓴다. Firestore 경로와 트랜잭션은 모른다.
      setTransfers(await transferRepository.listByEvent(eid))
    } catch (err) {
      console.error(err)
      setLoadError(
        errorCode(err) === 'permission-denied'
          ? '송금 내역을 볼 권한이 없습니다. 이 이벤트의 멤버만 볼 수 있습니다.'
          : '송금 내역을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void loadTransfers()
  }, [loadTransfers])

  // 보내는 사람: pending → sent. 되돌릴 수 없으므로 체크한 뒤에는 바꿀 수 없다.
  async function handleSent(t: Transfer) {
    if (busyId) return
    setBusyId(t.id)
    setActionError(null)
    try {
      await transferRepository.markSent(eid, t.id)
      await loadTransfers()
    } catch (err) {
      console.error(err)
      setActionError(
        errorCode(err) === 'permission-denied'
          ? '송금 완료로 바꿀 수 없습니다. 이미 처리됐거나 권한이 없습니다. 화면을 새로고침해 주세요.'
          : '송금 완료를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
      )
    } finally {
      setBusyId(null)
    }
  }

  // 받는 사람: sent → confirmed (SPEC 4절). pendingCount 감소와 완료 전환은 저장소가 한 트랜잭션으로 처리한다.
  async function handleConfirmed(t: Transfer) {
    if (busyId) return
    setBusyId(t.id)
    setActionError(null)
    try {
      await transferRepository.confirm(eid, t.id)
      await loadTransfers()
      onEventChanged()
    } catch (err) {
      console.error(err)
      if (err instanceof TransferNotSentError) {
        setActionError('아직 보낸 사람이 송금 완료를 표시하지 않았습니다. 화면을 새로고침해 주세요.')
        void loadTransfers()
      } else if (errorCode(err) === 'permission-denied') {
        setActionError('받았음을 표시할 수 없습니다. 이미 처리됐거나 권한이 없습니다. 화면을 새로고침해 주세요.')
      } else {
        setActionError('받았음을 저장하지 못했습니다. 아무것도 저장되지 않았습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      setBusyId(null)
    }
  }

  const nameOf = (uid: string) => members.find((m) => m.uid === uid)?.displayName ?? '알 수 없음'

  if (loading) {
    return (
      <section>
        <h2>송금</h2>
        <p className="muted">송금 내역을 불러오는 중…</p>
      </section>
    )
  }

  if (loadError) {
    return (
      <section>
        <h2>송금</h2>
        <p className="error" role="alert">
          {loadError}
        </p>
        <button type="button" onClick={() => void loadTransfers()}>
          다시 시도
        </button>
      </section>
    )
  }

  const outgoing = transfers.filter((t) => t.fromUid === me)
  const incoming = transfers.filter((t) => t.toUid === me)

  return (
    <section>
      {actionError && (
        <p className="error" role="alert">
          {actionError}
        </p>
      )}
      <h2>내가 보낼 돈</h2>
      {outgoing.length === 0 ? (
        <p className="muted">보낼 송금 없음</p>
      ) : (
        <ul className="event-list">
          {outgoing.map((t) => (
            <li key={t.id}>
              {nameOf(t.toUid)}에게 <strong>{formatWon(t.amount)}</strong>
              <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              {/* [Pattern: State] Client: 어떤 버튼을 보일지는 송금 상태 객체가 답한다. */}
              {!readOnly && transferStateOf(t.status).canMarkSent && (
                <label>
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={busyId !== null}
                    onChange={() => void handleSent(t)}
                  />{' '}
                  송금 완료 {busyId === t.id && '(저장 중…)'}
                  <span className="muted"> 체크하면 되돌릴 수 없습니다.</span>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>내가 받을 돈</h2>
      {incoming.length === 0 ? (
        <p className="muted">받을 송금 없음</p>
      ) : (
        <ul className="event-list">
          {incoming.map((t) => (
            <li key={t.id}>
              {nameOf(t.fromUid)}에게서 <strong>{formatWon(t.amount)}</strong>
              <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              {!readOnly && transferStateOf(t.status).canConfirm && (
                <button type="button" disabled={busyId !== null} onClick={() => void handleConfirmed(t)}>
                  {busyId === t.id ? '저장 중…' : '받았어요'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2>전체 정산표</h2>
      <button type="button" className="link" onClick={() => setShowAll((v) => !v)}>
        {showAll ? '전체 정산표 숨기기' : '전체 정산표 보기'}
      </button>
      {showAll &&
        (transfers.length === 0 ? (
          <p className="muted">송금 내역이 없습니다.</p>
        ) : (
          <ul className="event-list">
            {transfers.map((t) => (
              <li key={t.id}>
                {nameOf(t.fromUid)} → {nameOf(t.toUid)} <strong>{formatWon(t.amount)}</strong>
                <span className="muted"> · {TRANSFER_STATUS_LABEL[t.status]}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}
