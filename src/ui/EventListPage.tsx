import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { FirebaseClient } from '../data/firebase'
import { eventRepository } from '../data/repositories'
import { eventStateOf } from '../domain/states'
import type { EventStatus } from '../domain/types'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth } = FirebaseClient.getInstance()

type EventItem = {
  id: string
  name: string
  status: EventStatus
  isOwner: boolean
  createdAtMs: number
}

const STATUS_LABEL: Record<EventStatus, string> = {
  open: '진행 중',
  settling: '정산 중',
  settled: '완료',
}

// 헷갈리기 쉬운 문자(0, O, 1, I)는 뺐다. 32자라서 256 % 32 == 0, 치우침이 없다.
const INVITE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function makeInviteCode(length = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => INVITE_CODE_CHARS[b % INVITE_CODE_CHARS.length]).join('')
}

type Props = {
  displayName: string | null
  // 표시 이름이 바뀌면 값이 달라져 재렌더를 보장한다.
  profileVersion: number
}

export default function EventListPage({ displayName }: Props) {
  const navigate = useNavigate()

  const [events, setEvents] = useState<EventItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [signOutError, setSignOutError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)

  // user 객체가 제자리에서 갱신되므로 렌더 시점에 현재 값을 읽는다.
  const name = auth.currentUser?.displayName ?? displayName

  const loadEvents = useCallback(async () => {
    const user = auth.currentUser
    if (!user) return
    setLoading(true)
    setLoadError(null)
    try {
      // [Pattern: Repository] Client: 저장소 인터페이스로만 읽는다. Firestore 경로와 쿼리는 모른다.
      const mine = await eventRepository.findByMember(user.uid)
      const list: EventItem[] = mine.map((event) => ({
        id: event.id,
        name: event.name,
        status: event.status,
        isOwner: event.ownerId === user.uid,
        createdAtMs: event.createdAtMs,
      }))
      list.sort((a, b) => b.createdAtMs - a.createdAtMs)
      setEvents(list)
    } catch (err) {
      console.error(err)
      setLoadError('이벤트 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadEvents()
  }, [loadEvents])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    const user = auth.currentUser
    if (!user || creating) return

    const trimmed = newName.trim()
    if (!trimmed) {
      setCreateError('이벤트 이름을 입력해 주세요.')
      return
    }
    if (trimmed.length > 40) {
      setCreateError('이벤트 이름은 40자 이하로 입력해 주세요.')
      return
    }

    setCreating(true)
    setCreateError(null)
    try {
      const eid = await eventRepository.createWithOwner({
        name: trimmed,
        ownerId: user.uid,
        ownerName: user.displayName ?? '이름 없음',
        inviteCode: makeInviteCode(),
      })
      setNewName('')
      navigate(`/events/${eid}`)
    } catch (err) {
      console.error(err)
      setCreateError('이벤트를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      setCreating(false)
    }
  }

  async function handleSignOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await signOut(auth)
    } catch {
      setSignOutError('로그아웃에 실패했습니다. 다시 시도해 주세요.')
      setSigningOut(false)
    }
  }

  // [Pattern: State] Client: 보관함에 넣을지는 각 이벤트의 상태 객체가 정한다.
  const activeEvents = events.filter((ev) => !eventStateOf(ev.status).isArchived)
  const archivedEvents = events.filter((ev) => eventStateOf(ev.status).isArchived)

  function renderList(list: EventItem[], emptyText: string) {
    if (list.length === 0) {
      return <p className="muted">{emptyText}</p>
    }
    return (
      <ul className="event-list">
        {list.map((ev) => (
          <li key={ev.id}>
            <Link to={`/events/${ev.id}`} title={ev.name}>
              {ev.name}
            </Link>
            <span className={`badge badge-${ev.status}`}>{STATUS_LABEL[ev.status]}</span>
            <span className="muted"> · {ev.isOwner ? '방장' : '멤버'}</span>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <main className="card">
      <div className="top-bar">
        <span className="muted">{name ? `${name}님 환영합니다.` : '환영합니다.'}</span>
        <button type="button" className="link" onClick={handleSignOut} disabled={signingOut}>
          로그아웃
        </button>
      </div>
      {signOutError && (
        <p className="error" role="alert">
          {signOutError}
        </p>
      )}
      <h1>이벤트 목록</h1>

      <section>
      <h2>새 이벤트</h2>
      <form onSubmit={handleCreate} noValidate>
        <label>
          이벤트 이름
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="예: 제주도 여행"
            maxLength={40}
          />
        </label>
        {createError && (
          <p className="error" role="alert">
            {createError}
          </p>
        )}
        <button type="submit" disabled={creating}>
          {creating ? '만드는 중…' : '이벤트 만들기'}
        </button>
      </form>
      </section>

      <section>
        <h2>진행 중</h2>
        {loading ? (
          <p className="muted">불러오는 중…</p>
        ) : loadError ? (
          <>
            <p className="error" role="alert">
              {loadError}
            </p>
            <button type="button" onClick={() => void loadEvents()}>
              다시 시도
            </button>
          </>
        ) : (
          renderList(activeEvents, '진행 중인 이벤트가 없습니다. 새 이벤트를 만들거나 초대 링크로 참여해 보세요.')
        )}
      </section>

      {!loading && !loadError && (
        <section>
          <h2>완료 보관함</h2>
          {renderList(archivedEvents, '정산이 끝난 이벤트가 없습니다.')}
        </section>
      )}

    </main>
  )
}
