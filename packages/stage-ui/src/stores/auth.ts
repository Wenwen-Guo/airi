import type { Session, User } from 'better-auth'

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User>()
  const session = ref<Session>()

  const LOCAL_STORAGE_KEY = 'airi-local-auth'

  if (typeof window !== 'undefined') {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { user?: User; session?: Session }
        if (parsed.user)
          user.value = parsed.user
        if (parsed.session)
          session.value = parsed.session
      }
      catch {
        // ignore corrupted local auth data
        window.localStorage.removeItem(LOCAL_STORAGE_KEY)
      }
    }

    watch(
      [user, session],
      ([nextUser, nextSession]) => {
        if (!nextUser && !nextSession) {
          window.localStorage.removeItem(LOCAL_STORAGE_KEY)
          return
        }

        window.localStorage.setItem(
          LOCAL_STORAGE_KEY,
          JSON.stringify({
            user: nextUser,
            session: nextSession,
          }),
        )
      },
      { deep: true },
    )
  }

  // 本地登录：只要有 user 即认为已登录
  const isAuthenticated = computed(() => !!user.value)
  const userId = computed(() => user.value?.id ?? 'local')

  const isLoginOpen = ref(false)

  // 之前通过远程接口自动获取会话的逻辑，按需求先注释掉
  // import { fetchSession } from '../libs/auth'
  // const initialized = ref(false)
  // const initialize = () => {
  //   if (initialized.value)
  //     return
  //
  //   fetchSession().catch(() => {})
  //
  //   initialized.value = true
  // }
  //
  // initialize()

  function loginWithPassword(username: string, password: string) {
    const valid = username === 'admin' && password === 'admin123'
    if (!valid)
      return false

    // 本地假用户信息，强行断言到 User / Session 类型
    user.value = {
      id: 'admin',
      name: 'Admin',
      email: 'admin@example.com',
    } as unknown as User

    session.value = {
      id: 'local-session',
      userId: 'admin',
    } as unknown as Session

    isLoginOpen.value = false
    return true
  }

  function signOutLocal() {
    user.value = undefined
    session.value = undefined
    isLoginOpen.value = true
  }

  return {
    user,
    userId,
    session,
    isAuthenticated,
    isLoginOpen,

    loginWithPassword,
    signOutLocal,
  }
})
