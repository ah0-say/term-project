import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { collection, doc, getDoc, getDocs, orderBy, query } from 'firebase/firestore'
import { FirebaseClient } from '../data/firebase'
import RoundsSection from './RoundsSection'
import StartSettlementSection from './StartSettlementSection'
import TransferSection from './TransferSection'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth, db } = FirebaseClient.getInstance()

// 베이스라인: 화면과 Firestore 요청을 이 컴포넌트에 모아 둔다.

type EventStatus = 'open' | 'settling' | 'settled'

type EventInfo = {
  name: string
  status: EventStatus
  ownerId: string
  inviteCode: string
}

type Member = {
  uid: string
  displayName: string
  role: 'owner' | 'member'
}

const STATUS_LABEL: Record<EventStatus, string> = {
  open: '진행 중',
  settling: '정산 중',
  settled: '완료',
}

function errorCode(err: unknown): string {
  return (err as { code?: string }).code ?? ''
}

export default function EventDetailPage() {
  const { eid = '' } = useParams()

  const [event, setEvent] = useState<EventInfo | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copyMessage, setCopyMessage] = useState<string | null>(null)

  // silent면 로딩 화면 없이 다시 읽는다(화면 상태를 유지한 채 갱신할 때).
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setError(null)
    try {
      const eventSnap = await getDoc(doc(db, 'events', eid))
      if (!eventSnap.exists()) {
        setError('이벤트를 찾을 수 없습니다.')
        return
      }
      const data = eventSnap.data()
      setEvent({
        name: String(data.name ?? ''),
        status: data.status as EventStatus,
        ownerId: String(data.ownerId ?? ''),
        inviteCode: String(data.inviteCode ?? ''),
      })

      const memberSnap = await getDocs(
        query(collection(db, 'events', eid, 'members'), orderBy('joinedAt')),
      )
      setMembers(
        memberSnap.docs.map((m) => ({
          uid: m.id,
          displayName: String(m.data().displayName ?? '이름 없음'),
          role: m.data().role === 'owner' ? 'owner' : 'member',
        })),
      )
    } catch (err) {
      console.error(err)
      if (errorCode(err) === 'permission-denied') {
        // 비멤버는 Rules에서 읽기가 거절된다.
        setError('이 이벤트에 접근할 권한이 없습니다. 초대 링크로 먼저 참여해 주세요.')
      } else {
        setError('이벤트를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.')
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [eid])

  useEffect(() => {
    void load()
  }, [load])

  // HashRouter를 쓰므로 초대 링크는 #/join/... 형태다.
  const inviteLink = event
    ? `${window.location.origin}${window.location.pathname}#/join/${eid}?code=${event.inviteCode}`
    : ''

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteLink)
      setCopyMessage('초대 링크를 복사했습니다.')
    } catch {
      setCopyMessage('복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.')
    }
  }

  if (loading) {
    return <p className="center-text">불러오는 중…</p>
  }

  if (error || !event) {
    return (
      <main className="card">
        <p className="error" role="alert">
          {error ?? '이벤트를 불러오지 못했습니다.'}
        </p>
        <Link to="/">이벤트 목록으로</Link>
      </main>
    )
  }

  const isOwner = event.ownerId === auth.currentUser?.uid

  return (
    <main className="card wide">
      <Link to="/">← 이벤트 목록</Link>
      <h1>{event.name}</h1>
      <p>
        <span className={`badge badge-${event.status}`}>{STATUS_LABEL[event.status]}</span>
        {isOwner && <span className="muted"> · 내가 방장</span>}
      </p>

      <section>
        <h2>멤버 {members.length}명</h2>
        <ul className="event-list">
          {members.map((m) => (
            <li key={m.uid}>
              {m.displayName}
              {m.role === 'owner' && <span className="muted"> · 방장</span>}
              {m.uid === auth.currentUser?.uid && <span className="muted"> · 나</span>}
            </li>
          ))}
        </ul>
      </section>

      {event.status === 'open' && (
        <section>
          <h2>초대 링크</h2>
          <input type="text" value={inviteLink} readOnly onFocus={(e) => e.target.select()} />
          <button type="button" onClick={handleCopy}>
            링크 복사
          </button>
          {copyMessage && <p className="muted">{copyMessage}</p>}
        </section>
      )}

      <RoundsSection
        eid={eid}
        members={members.map((m) => ({ uid: m.uid, displayName: m.displayName }))}
        isOwner={isOwner}
        editable={event.status === 'open'}
      />

      {isOwner && event.status === 'open' && (
        <StartSettlementSection eid={eid} onStarted={() => void load(true)} />
      )}

      {event.status === 'settled' && (
        <p className="muted" role="status">
          정산이 끝난 이벤트입니다. 완료 보관함에 있으며 읽기만 할 수 있습니다.
        </p>
      )}

      {event.status !== 'open' && auth.currentUser && (
        <TransferSection
          eid={eid}
          me={auth.currentUser.uid}
          members={members}
          onEventChanged={() => void load(true)}
          readOnly={event.status === 'settled'}
        />
      )}
    </main>
  )
}
