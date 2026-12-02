import type {
  EventRepository,
  MemberRepository,
  RoundRepository,
  TransferRepository,
} from '../domain/repositories'
import { FirebaseClient } from './firebase'
import {
  FirestoreEventRepository,
  FirestoreMemberRepository,
  FirestoreRoundRepository,
  FirestoreTransferRepository,
} from './firestoreRepositories'

// 화면이 쓰는 저장소 인스턴스. 타입은 인터페이스라서 화면은 Firestore 구현체를 모른다.
// 다른 저장 방식으로 바꾸려면 이 파일에서 만드는 구현체만 바꾸면 된다.
// [Pattern: Repository] 조립 지점: Firestore 구현체를 만들어 인터페이스 타입으로 내보낸다.
const { db } = FirebaseClient.getInstance()

export const eventRepository: EventRepository = new FirestoreEventRepository(db)
export const memberRepository: MemberRepository = new FirestoreMemberRepository(db)
export const roundRepository: RoundRepository = new FirestoreRoundRepository(db)
export const transferRepository: TransferRepository = new FirestoreTransferRepository(db)
