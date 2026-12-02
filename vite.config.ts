import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // Rules 테스트는 에뮬레이터가 필요하므로 npm test에서 빼고 npm run test:rules로만 실행한다.
    exclude: [...configDefaults.exclude, 'tests/rules/**'],
  },
})
