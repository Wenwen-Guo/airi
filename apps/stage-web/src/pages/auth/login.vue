<script setup lang="ts">
import { Button, Input } from '@proj-airi/ui'
import { useMediaQuery } from '@vueuse/core'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

import { useAuthStore } from '@proj-airi/stage-ui/stores/auth'

const router = useRouter()

const isDesktop = useMediaQuery('(min-width: 768px)')

const username = ref('')
const password = ref('')
const loading = ref(false)

const authStore = useAuthStore()

// 之前通过 OAuth 登录 + 远程会话检查的逻辑先注释掉
// import type { OAuthProvider } from '@proj-airi/stage-ui/libs/auth'
// import { LoginDrawer } from '@proj-airi/stage-ui/components/auth'
// import { fetchSession, signIn } from '@proj-airi/stage-ui/libs/auth'
//
// const loading = ref<Record<OAuthProvider, boolean>>({
//   google: false,
//   github: false,
// })
//
// async function handleSignIn(provider: OAuthProvider) {
//   loading.value[provider] = true
//   try {
//     await signIn(provider)
//   }
//   catch (error) {
//     toast.error(error instanceof Error ? error.message : 'An unknown error occurred')
//   }
//   finally {
//     loading.value[provider] = false
//   }
// }
//
// onMounted(() => {
//   fetchSession()
//     .then((authenticated) => {
//       if (authenticated || !isDesktop.value) {
//         router.replace('/')
//       }
//     })
//     .catch(() => {})
// })
//
// watch(isDesktop, (val) => {
//   if (!val) {
//     router.replace('/')
//   }
// })

async function handleLocalLogin() {
  if (!username.value || !password.value) {
    toast.error('请输入账号和密码')
    return
  }

  loading.value = true
  try {
    const ok = authStore.loginWithPassword(username.value, password.value)
    if (!ok) {
      toast.error('账号或密码错误')
      return
    }

    toast.success('登录成功')
    router.replace('/')
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="min-h-screen flex flex-col items-center justify-center bg-neutral-100 dark:bg-neutral-950">
    <div class="mb-8 flex flex-col items-center gap-4">
      <img src="../../assets/logo.svg" class="h-24 w-24 rounded-3xl shadow-lg">
      <div class="text-3xl font-bold">
        AIRI Stage
      </div>
    </div>

    <div
      class="w-full max-w-xs rounded-2xl bg-white/80 p-6 shadow-lg dark:bg-neutral-900/90"
    >
      <div class="mb-4 text-center text-xl font-semibold">
        本地登录
      </div>
      <div class="mb-4 text-xs text-neutral-500 dark:text-neutral-400 text-center">
        使用固定账号密码登录（admin / admin123），仅在本地生效。
      </div>
      <div class="flex flex-col gap-3">
        <Input
          v-model="username"
          type="text"
          placeholder="账号：admin"
          class="w-full"
        />
        <Input
          v-model="password"
          type="password"
          placeholder="密码：admin123"
          class="w-full"
        />
        <Button
          :class="['w-full', 'py-2.5', 'flex', 'items-center', 'justify-center']"
          :loading="loading"
          @click="handleLocalLogin"
        >
          登录
        </Button>
      </div>
    </div>
  </div>
</template>
