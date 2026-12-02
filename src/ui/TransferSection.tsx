import { useCallback, useEffect, useState } from 'react'
import { collection, doc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore'
import { db } from '../data/firebase'
import type { TransferStatus } from '../domain/types'

// 베이스라인: 화면과 Firestore 요청을 이 컴포넌트에 모아 둔다.

type Transfer = {
  id: string
  fromUid: string
  toUid: string
  amount: number
  status: TransferStatus
}

type Props = {
  eid: string
  /** 로그인한 사용자 uid. */
  me: string
  members: { uid: string; displayName: string }[]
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

export default function TransferSection({ eid, me, members }: Props) {
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  // 저장 중인 송금 id와 저장 실패 메시지.
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const loadTransfers = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const snap = await getDocs(collection(db, 'events', eid, 'transfers'))
      const list = snap.docs.map((d) => ({
        id: d.id,
        fromUid: String(d.data().fromUid ?? ''),
        toUid: String(d.data().toUid ?? ''),
        amount: Number(d.data().amount ?? 0),
        status: d.data().status as TransferStatus,
      }))
      // 표시 순서를 고정한다: (fromUid, toUid) 순.
      list.sort((a, b) => (a.fromUid + a.toUid < b.fromUid + b.toUid ? -1 : 1))
      setTransfers(list)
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
      await updateDoc(doc(db, 'events', eid, 'transfers', t.id), {
        status: 'sent',
        sentAt: serverTimestamp(),
      })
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

  const nameOf =(uid: string) => members.find((m) => m.uid === uid)?.displayName ?? '알 수 없음'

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
              {t.status === 'pending' && (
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
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
