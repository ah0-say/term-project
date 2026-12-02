import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app'
import { getAuth, type Auth } from 'firebase/auth'
import { getFirestore, type Firestore } from 'firebase/firestore'

/** 앱 전체가 공유하는 Firebase 인스턴스 묶음. 호출부는 이 모양만 안다. */
export interface FirebaseServices {
  readonly app: FirebaseApp
  readonly auth: Auth
  readonly db: Firestore
}

// [Pattern:Singleton] Singleton: Firebase 앱, Auth, Firestore를 한 번만 만들고 모든 호출부가 같은 인스턴스를 쓰게 한다.
export class FirebaseClient implements FirebaseServices {
  // [Pattern:Singleton] 유일한 인스턴스 보관소. getInstance 밖에서는 바꿀 수 없다.
  private static instance: FirebaseClient | null = null

  readonly app: FirebaseApp
  readonly auth: Auth
  readonly db: Firestore

  // [Pattern:Singleton] private 생성자: 외부에서 new FirebaseClient()로 두 번째 인스턴스를 만들 수 없다.
  private constructor() {
    // 모듈이 다시 평가돼(예: 개발 서버 HMR) static 필드가 비어도 SDK에 남은 기본 앱을 재사용한다.
    this.app =
      getApps().length > 0
        ? getApp()
        : initializeApp({
            apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
            authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
            projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
            appId: import.meta.env.VITE_FIREBASE_APP_ID,
          })
    this.auth = getAuth(this.app)
    this.db = getFirestore(this.app)
  }

  // [Pattern:Singleton] 유일한 접근 지점. 처음 호출할 때 만들고, 이후에는 같은 인스턴스를 돌려준다.
  static getInstance(): FirebaseClient {
    if (FirebaseClient.instance === null) {
      FirebaseClient.instance = new FirebaseClient()
    }
    return FirebaseClient.instance
  }
}

// 호출부 교체 전까지 기존 import가 동작하도록 남겨 둔 별칭. 다음 커밋에서 지운다.
export const { auth, db } = FirebaseClient.getInstance()
