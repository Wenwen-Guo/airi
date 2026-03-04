<script setup lang="ts">
import type { SpeechProviderWithExtraOptions } from '@xsai-ext/providers/utils'
import { SpeechPlayground, SpeechProviderSettings } from '@proj-airi/stage-ui/components'
import { useSpeechStore } from '@proj-airi/stage-ui/stores/modules/speech'
import { useProvidersStore } from '@proj-airi/stage-ui/stores/providers'
import { Button, FieldInput } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
const VITE_VOLCENGINE_SPEECH_BASE_URL_VOICE_CLONE = import.meta.env.VITE_VOLCENGINE_SPEECH_BASE_URL_VOICE_CLONE as string | undefined

const providerId = 'volcengine'
const defaultModel = 'v1'

const speechStore = useSpeechStore()
const providersStore = useProvidersStore()
const { providers } = storeToRefs(providersStore)

// 凭证由后端代理携带，仅需 Base URL 即视为已配置，无需填写 API Key / App ID。
const apiKeyConfigured = computed(() => !!providers.value[providerId]?.baseUrl)

// Get available voices for Volcengine
const availableVoices = computed(() => {
  return speechStore.availableVoices[providerId] || []
})

// --- Volcengine 语音合成 ---
async function handleGenerateSpeech(input: string, voiceId: string, _useSSML: boolean) {
  const provider = await providersStore.getProviderInstance(providerId) as SpeechProviderWithExtraOptions<string, any>
  if (!provider) {
    throw new Error('Failed to initialize speech provider')
  }

  // Get provider configuration
  const providerConfig = providersStore.getProviderConfig(providerId)

  // Get model from configuration or use default
  const model = providerConfig.model as string | undefined || defaultModel

  return await speechStore.speech(
    provider,
    model,
    input,
    voiceId,
    {
      ...providerConfig,
    },
  )
}

onMounted(async () => {
  const providerConfig = providersStore.getProviderConfig(providerId)
  const providerMetadata = providersStore.getProviderMetadata(providerId)
  if (await providerMetadata.validators.validateProviderConfig(providerConfig)) {
    await speechStore.loadVoicesForProvider(providerId)
  }
  else {
    console.error('Failed to validate provider config', providerConfig)
  }
})

watch(providers, async () => {
  const providerConfig = providersStore.getProviderConfig(providerId)
  const providerMetadata = providersStore.getProviderMetadata(providerId)
  if (await providerMetadata.validators.validateProviderConfig(providerConfig)) {
    await speechStore.loadVoicesForProvider(providerId)
  }
  else {
    console.error('Failed to validate provider config', providerConfig)
  }
}, {
  immediate: true,
  deep: true,
})

// --- 火山引擎 声音复刻（本地代理 http://127.0.0.1:8787/voice-clone）---
const LANGUAGE_OPTIONS = [
  { value: 0, label: '中文' },
  { value: 1, label: '英文' },
  { value: 2, label: '日语' },
  { value: 3, label: '西班牙语' },
  { value: 4, label: '印尼语' },
  { value: 5, label: '葡萄牙语' },
  { value: 6, label: '德语' },
  { value: 7, label: '法语' },
] as const

const cloneName = ref('')
const cloneFile = ref<File | null>(null)
const cloneStatus = ref('')
const cloneStatusTone = ref<'idle' | 'success' | 'error' | 'loading'>('idle')
const fileInputRef = ref<HTMLInputElement | null>(null)
const audioPreviewUrl = ref<string | null>(null)
const selectedLanguage = ref<number>(0)

// 麦克风录音相关状态
const isRecording = ref(false)
const mediaRecorder = ref<MediaRecorder | null>(null)
const recordedChunks = ref<Blob[]>([])
const activeStream = ref<MediaStream | null>(null)
const recordingSeconds = ref(0)
let recordingTimer: number | null = null

const recordingDurationText = computed(() => {
  const minutes = Math.floor(recordingSeconds.value / 60).toString().padStart(2, '0')
  const seconds = (recordingSeconds.value % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
})

watch(cloneFile, (file, oldFile) => {
  if (audioPreviewUrl.value && oldFile)
    URL.revokeObjectURL(audioPreviewUrl.value)

  audioPreviewUrl.value = file ? URL.createObjectURL(file) : null
})

function handleCloneFileChange(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  cloneFile.value = file || null
  if (file) {
    cloneStatusTone.value = 'idle'
    cloneStatus.value = ''
  }

  // 允许重复选择同一个文件
  target.value = ''
}

function triggerSelectCloneFile() {
  cloneStatus.value = ''
  fileInputRef.value?.click()
}

async function startMicRecording() {
  try {
    if (!('mediaDevices' in navigator) || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前环境不支持麦克风录音，请检查浏览器或应用权限。')
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    activeStream.value = stream

    recordedChunks.value = []
    const recorder = new MediaRecorder(stream)

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0)
        recordedChunks.value.push(event.data)
    }

    recorder.onstop = () => {
      try {
        const blob = new Blob(recordedChunks.value, { type: recorder.mimeType || 'audio/webm' })
        const file = new File([blob], 'voice-clone-recording.webm', { type: blob.type })
        cloneFile.value = file
        cloneStatusTone.value = 'success'
        cloneStatus.value = `已录制音频，将用于声音复刻：${file.name}`
      }
      finally {
        activeStream.value?.getTracks().forEach(track => track.stop())
        activeStream.value = null
        mediaRecorder.value = null
        recordedChunks.value = []
        isRecording.value = false
        if (recordingTimer !== null) {
          window.clearInterval(recordingTimer)
          recordingTimer = null
        }
      }
    }

    mediaRecorder.value = recorder
    recorder.start()
    isRecording.value = true
    recordingSeconds.value = 0
    if (recordingTimer !== null) {
      window.clearInterval(recordingTimer)
      recordingTimer = null
    }
    recordingTimer = window.setInterval(() => {
      recordingSeconds.value += 1
    }, 1000)
    cloneStatusTone.value = 'loading'
    cloneStatus.value = '正在录音…再次点击“停止录音”完成并使用这段音频。'
  }
  catch (error) {
    console.error('startMicRecording failed:', error)
    cloneStatusTone.value = 'error'
    cloneStatus.value = error instanceof Error ? error.message : String(error)
    activeStream.value?.getTracks().forEach(track => track.stop())
    activeStream.value = null
    mediaRecorder.value = null
    recordedChunks.value = []
    isRecording.value = false
    if (recordingTimer !== null) {
      window.clearInterval(recordingTimer)
      recordingTimer = null
    }
  }
}

function stopMicRecording() {
  if (mediaRecorder.value && mediaRecorder.value.state !== 'inactive') {
    mediaRecorder.value.stop()
  }
}

function toggleMicRecording() {
  if (!isRecording.value)
    void startMicRecording()
  else
    stopMicRecording()
}

function handleRestartRecording() {
  cloneFile.value = null
  cloneStatusTone.value = 'idle'
  cloneStatus.value = ''
  if (isRecording.value) {
    stopMicRecording()
    window.setTimeout(() => {
      void startMicRecording()
    }, 300)
  }
  else {
    void startMicRecording()
  }
}

onBeforeUnmount(() => {
  if (audioPreviewUrl.value)
    URL.revokeObjectURL(audioPreviewUrl.value)

  activeStream.value?.getTracks().forEach(track => track.stop())
  if (mediaRecorder.value && mediaRecorder.value.state !== 'inactive')
    mediaRecorder.value.stop()
  if (recordingTimer !== null) {
    window.clearInterval(recordingTimer)
    recordingTimer = null
  }
})

async function handleStartVoiceClone() {
  if (!cloneFile.value) {
    cloneStatusTone.value = 'error'
    cloneStatus.value = '请先选择一段用于复刻的音频文件。'
    return
  }

  try {
    cloneStatusTone.value = 'loading'
    cloneStatus.value = '正在上传音频并创建声音，请稍候……'

    const formData = new FormData()
    formData.append('file', cloneFile.value)
    formData.append('language', String(selectedLanguage.value))
    if (cloneName.value.trim())
      formData.append('name', cloneName.value.trim())

    const response = await fetch(VITE_VOLCENGINE_SPEECH_BASE_URL_VOICE_CLONE, {
      method: 'POST',
      body: formData,
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`声音复刻请求失败：HTTP ${response.status} ${response.statusText} ${text}`)
    }

    let message = '声音复刻已提交。'
    try {
      const data = await response.json() as any
      const id = data?.id ?? data?.voiceId ?? data?.voiceType
      if (id)
        message = `声音复刻成功，返回 ID：${id}`
    }
    catch {
      // 返回的不是 JSON，就使用默认提示
    }

    cloneStatusTone.value = 'success'
    cloneStatus.value = message
  }
  catch (error) {
    console.error('Volcengine voice clone failed:', error)
    cloneStatusTone.value = 'error'
    cloneStatus.value = error instanceof Error ? error.message : String(error)
  }
}
</script>

<template>
  <SpeechProviderSettings
    :provider-id="providerId"
    :default-model="defaultModel"
    :show-api-key-field="false"
    :show-voice-section="false"
  >
    <!-- 左侧：火山引擎声音复刻 -->
    <template #basic-settings>
      <div flex="~ col gap-4">
        <div class="rounded-xl border border-neutral-200 bg-white/80 p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900/40">
          <div class="mb-3 flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-medium text-neutral-900 dark:text-neutral-50">
                {{ cloneFile ? '上传完成，一键复刻' : '我要复刻' }}
              </span>
              <div class="flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                <span>语种</span>
                <select
                  v-model.number="selectedLanguage"
                  class="h-6 rounded border border-neutral-300 bg-transparent px-2 text-xs text-neutral-700 outline-none transition-colors dark:border-neutral-600 dark:bg-neutral-900/80 dark:text-neutral-200"
                >
                  <option
                    v-for="option in LANGUAGE_OPTIONS"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select>
                <span>音色</span>
              </div>
            </div>
            <button
              v-if="cloneFile"
              type="button"
              class="text-xs text-primary-500 hover:text-primary-600 dark:text-primary-400"
              @click="triggerSelectCloneFile"
            >
              重新上传
            </button>
          </div>

          <template v-if="isRecording">
            <div class="flex flex-col items-center gap-4 py-6 text-center">
              <p class="text-sm text-neutral-500 dark:text-neutral-400">
                请大声朗读下面文案
              </p>
              <p class="max-w-[520px] text-lg font-medium leading-relaxed text-neutral-900 dark:text-neutral-50">
                贝加尔湖是世界上最古老、最深的淡水湖泊，位于俄罗斯西伯利亚地区，湖水极其清澈透明，是世界上最纯净的湖泊之一。
              </p>
              <Button
                size="lg"
                class="mt-2 px-8"
                @click="toggleMicRecording"
              >
                完成录制
              </Button>
              <div class="mt-4 flex items-center gap-6 text-xs text-neutral-500 dark:text-neutral-400">
                <span>{{ recordingDurationText }}</span>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-xs text-primary-500 hover:text-primary-600 dark:text-primary-400"
                  @click="handleRestartRecording"
                >
                  <span class="i-solar:refresh-line-duotone" />
                  <span>重新录制</span>
                </button>
              </div>
            </div>
          </template>

          <template v-else-if="!cloneFile">
            <div class="flex flex-col gap-3 sm:flex-row">
              <Button
                class="flex-1 justify-center"
                size="lg"
                @click="triggerSelectCloneFile"
              >
                上传声音
              </Button>
              <Button
                class="flex-1 justify-center"
                size="lg"
                variant="secondary"
                @click="toggleMicRecording"
              >
                开始录制
              </Button>
            </div>
            <p class="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
              支持上传 m4a / wav / mp3 等常见音频格式，或直接用麦克风录制一段清晰、干净的人声片段。
            </p>
          </template>

          <template v-else>
            <div class="flex flex-col gap-3">
              <div class="flex items-center gap-3">
                <audio
                  v-if="audioPreviewUrl"
                  :src="audioPreviewUrl"
                  controls
                  class="max-w-full flex-1"
                />
              </div>
              <div class="flex flex-col gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                <span class="max-w-[260px] truncate">
                  {{ cloneFile.name }}
                </span>
                <span>
                  建议选择时长 10 秒以上、背景安静的清晰语音。
                </span>
              </div>

              <div class="flex flex-row gap-3">
                <Button
                  class="flex-1 justify-center"
                  variant="primary"
                  :disabled="cloneStatusTone === 'loading'"
                  @click="handleStartVoiceClone"
                >
                  {{ cloneStatusTone === 'loading' ? '正在复刻...' : '开始复刻' }}
                </Button>
              </div>
            </div>
          </template>

          <p
            v-if="cloneStatus"
            :class="[
              'mt-3 text-xs',
              cloneStatusTone === 'success' ? 'text-green-500' : '',
              cloneStatusTone === 'error' ? 'text-red-500' : '',
              cloneStatusTone === 'loading' ? 'text-neutral-500' : '',
            ]"
          >
            {{ cloneStatus }}
          </p>
        </div>

        <input
          ref="fileInputRef"
          type="file"
          accept="audio/*"
          class="hidden"
          @change="handleCloneFileChange"
        >
      </div>
    </template>

    <!-- 右侧：语音合成 Playground（使用上方列表选择好的 VoiceType） -->
    <template #playground>
      <SpeechPlayground
        :available-voices="availableVoices"
        :generate-speech="handleGenerateSpeech"
        :api-key-configured="apiKeyConfigured"
        default-text="你好，这里是火山引擎语音合成测试。"
      />
    </template>
  </SpeechProviderSettings>
</template>

<route lang="yaml">
  meta:
    layout: settings
    stageTransition:
      name: slide
  </route>
