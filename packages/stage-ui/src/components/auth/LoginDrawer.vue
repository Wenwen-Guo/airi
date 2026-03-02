<script setup lang="ts">
import { Button, Input } from '@proj-airi/ui'
import { useResizeObserver, useScreenSafeArea } from '@vueuse/core'
import { DrawerContent, DrawerHandle, DrawerOverlay, DrawerPortal, DrawerRoot } from 'vaul-vue'
import { ref } from 'vue'
import { toast } from 'vue-sonner'

import { useAuthStore } from '../../stores/auth'

const open = defineModel<boolean>('open', { required: true })

const screenSafeArea = useScreenSafeArea()
useResizeObserver(document.documentElement, () => screenSafeArea.update())

const username = ref('')
const password = ref('')
const loading = ref(false)

const authStore = useAuthStore()

// 之前的第三方登录入口先按需求注释掉
// import type { OAuthProvider } from '../../libs/auth'
// import { signIn } from '../../libs/auth'
// const oauthLoading = ref<Record<OAuthProvider, boolean>>({
//   google: false,
//   github: false,
// })
// async function handleSignIn(provider: OAuthProvider) {
//   oauthLoading.value[provider] = true
//   try {
//     await signIn(provider)
//   }
//   catch (error) {
//     toast.error(error instanceof Error ? error.message : 'An unknown error occurred')
//   }
//   finally {
//     oauthLoading.value[provider] = false
//   }
// }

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
    open.value = false
  }
  finally {
    loading.value = false
  }
}
</script>

<template>
  <DrawerRoot v-model:open="open" should-scale-background>
    <DrawerPortal>
      <DrawerOverlay class="fixed inset-0 z-1000 bg-black/40" />
      <DrawerContent
        class="fixed bottom-0 left-0 right-0 z-1001 flex flex-col rounded-t-3xl bg-white outline-none dark:bg-neutral-900"
        :style="{ paddingBottom: `${Math.max(Number.parseFloat(screenSafeArea.bottom.value.replace('px', '')), 24)}px` }"
      >
        <div class="px-6 pt-2">
          <DrawerHandle class="mb-6" />
          <div class="mb-4 text-2xl font-bold">
            本地登录
          </div>
          <div class="flex flex-col gap-3">
            <Input
              v-model="username"
              type="text"
              class="w-full"
              placeholder="账号：admin"
            />
            <Input
              v-model="password"
              type="password"
              class="w-full"
              placeholder="密码：admin123"
            />
            <Button
              :class="['w-full', 'py-3', 'flex', 'items-center', 'justify-center', 'gap-2', 'text-base', 'rounded-2xl']"
              :loading="loading"
              @click="handleLocalLogin"
            >
              <span>登录</span>
            </Button>
          </div>
          <div class="mt-6 pb-2 text-center text-xs text-gray-400">
            使用本地账号登录（admin / admin123），不再访问远程服务器。
          </div>
        </div>
      </DrawerContent>
    </DrawerPortal>
  </DrawerRoot>
</template>
