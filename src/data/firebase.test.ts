import { beforeEach, describe, expect, it, vi } from 'vitest'

// 실제 Firebase에 연결하지 않도록 SDK 함수를 가짜로 바꾸고, 몇 번 호출되는지 센다.
const sdk = vi.hoisted(() => {
  const createdApp = { name: '[DEFAULT]', kind: 'created' }
  const existingApp = { name: '[DEFAULT]', kind: 'existing' }
  return {
    createdApp,
    existingApp,
    initializeApp: vi.fn(() => createdApp),
    getApps: vi.fn((): unknown[] => []),
    getApp: vi.fn(() => existingApp),
    getAuth: vi.fn((app: unknown) => ({ kind: 'auth', app })),
    getFirestore: vi.fn((app: unknown) => ({ kind: 'db', app })),
  }
})

vi.mock('firebase/app', () => ({
  initializeApp: sdk.initializeApp,
  getApps: sdk.getApps,
  getApp: sdk.getApp,
}))
vi.mock('firebase/auth', () => ({ getAuth: sdk.getAuth }))
vi.mock('firebase/firestore', () => ({ getFirestore: sdk.getFirestore }))

/** static 인스턴스가 비어 있는 새 모듈을 불러온다. */
async function freshModule() {
  vi.resetModules()
  return import('./firebase')
}

beforeEach(() => {
  vi.clearAllMocks()
  sdk.getApps.mockReturnValue([])
})

describe('FirebaseClient (Singleton)', () => {
  it('모듈을 불러오기만 해서는 Firebase를 초기화하지 않는다', async () => {
    await freshModule()
    expect(sdk.initializeApp).not.toHaveBeenCalled()
  })

  it('getInstance를 여러 번 호출해도 같은 인스턴스를 돌려주고 초기화는 한 번만 한다', async () => {
    const { FirebaseClient } = await freshModule()
    const first = FirebaseClient.getInstance()
    const second = FirebaseClient.getInstance()
    const third = FirebaseClient.getInstance()

    expect(second).toBe(first)
    expect(third).toBe(first)
    expect(sdk.initializeApp).toHaveBeenCalledTimes(1)
    expect(sdk.getAuth).toHaveBeenCalledTimes(1)
    expect(sdk.getFirestore).toHaveBeenCalledTimes(1)
  })

  it('auth와 db는 같은 app 인스턴스로 만든다', async () => {
    const { FirebaseClient } = await freshModule()
    const client = FirebaseClient.getInstance()

    expect(client.app).toBe(sdk.createdApp)
    expect(sdk.getAuth).toHaveBeenCalledWith(sdk.createdApp)
    expect(sdk.getFirestore).toHaveBeenCalledWith(sdk.createdApp)
    expect(client.auth).toBe(sdk.getAuth.mock.results[0].value)
    expect(client.db).toBe(sdk.getFirestore.mock.results[0].value)
  })

  it('여러 호출부가 꺼낸 auth와 db는 같은 객체다', async () => {
    const { FirebaseClient } = await freshModule()
    const { auth: authInPageA, db: dbInPageA } = FirebaseClient.getInstance()
    const { auth: authInPageB, db: dbInPageB } = FirebaseClient.getInstance()

    expect(authInPageB).toBe(authInPageA)
    expect(dbInPageB).toBe(dbInPageA)
  })

  it('모듈이 다시 평가돼도 SDK에 남은 기본 앱을 재사용하고 initializeApp을 다시 부르지 않는다', async () => {
    // 개발 서버 HMR처럼 static 필드는 비었지만 SDK에는 앱이 이미 있는 상황.
    sdk.getApps.mockReturnValue([sdk.existingApp])
    const { FirebaseClient } = await freshModule()
    const client = FirebaseClient.getInstance()

    expect(sdk.initializeApp).not.toHaveBeenCalled()
    expect(sdk.getApp).toHaveBeenCalledTimes(1)
    expect(client.app).toBe(sdk.existingApp)
  })

  it('생성자는 private이라 외부에서 new로 만들 수 없다(타입 검사)', async () => {
    const { FirebaseClient } = await freshModule()
    // 이 줄이 타입 오류가 아니게 되면(생성자가 public이 되면) npm run build가 실패한다.
    // @ts-expect-error private 생성자
    const makeSecond = () => new FirebaseClient()
    expect(typeof makeSecond).toBe('function')
  })
})
