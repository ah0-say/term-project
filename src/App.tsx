import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, type Location } from 'react-router-dom'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { FirebaseClient } from './data/firebase'
import LoginPage from './ui/LoginPage'
import EventListPage from './ui/EventListPage'
import EventDetailPage from './ui/EventDetailPage'
import JoinPage from './ui/JoinPage'
import './App.css'

// [Pattern:Singleton] Client: 직접 만들지 않고 getInstance로 공유 인스턴스를 얻는다.
const { auth } = FirebaseClient.getInstance()

/** 로그인하지 않았으면 로그인 화면으로 보내고, 원래 가려던 주소를 함께 넘긴다. */
function RequireAuth({ user, children }: { user: User | null; children: ReactNode }) {
  const location = useLocation()
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }
  return children
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  // updateProfile은 user 객체를 제자리에서 바꾸므로, 카운터를 올려 재렌더시킨다.
  const [profileVersion, setProfileVersion] = useState(0)
  const location = useLocation()

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u)
      setLoading(false)
    })
    return unsubscribe
  }, [])

  if (loading) {
    return <p className="center-text">불러오는 중…</p>
  }

  // 초대 링크로 들어왔다가 로그인한 경우, 로그인 후 그 링크로 돌아간다.
  const from = (location.state as { from?: Location } | null)?.from
  const afterLogin = from ? `${from.pathname}${from.search}` : '/'

  return (
    <>
      {/* 모든 화면 위에 서비스 이름을 둔다. 누르면 이벤트 목록(비로그인이면 로그인)으로 간다. */}
      <header className="site-brand">
        <Link to="/">N빵 정산</Link>
        <p>여러 차수의 모임 지출을 나누고, 송금 확인까지 한 번에</p>
      </header>
    <Routes>
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to={afterLogin} replace />
          ) : (
            <LoginPage onProfileUpdated={() => setProfileVersion((v) => v + 1)} />
          )
        }
      />
      <Route
        path="/"
        element={
          <RequireAuth user={user}>
            <EventListPage displayName={user?.displayName ?? null} profileVersion={profileVersion} />
          </RequireAuth>
        }
      />
      <Route
        path="/events/:eid"
        element={
          <RequireAuth user={user}>
            <EventDetailPage />
          </RequireAuth>
        }
      />
      <Route
        path="/join/:eid"
        element={
          <RequireAuth user={user}>
            <JoinPage />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  )
}

export default App
