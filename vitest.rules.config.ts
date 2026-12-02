import { defineConfig } from 'vitest/config'

// Firestore Security Rules 테스트 전용 설정. npm run test:rules가 에뮬레이터를 띄운 뒤 실행한다.
export default defineConfig({
  test: {
    include: ['tests/rules/**/*.test.ts'],
    environment: 'node',
    // 모든 파일이 같은 에뮬레이터 데이터를 지우고 다시 쓰므로 파일을 동시에 돌리지 않는다.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
})
