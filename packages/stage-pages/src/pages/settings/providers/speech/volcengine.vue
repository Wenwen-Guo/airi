<script setup lang="ts">
import type { SpeechProviderWithExtraOptions } from '@xsai-ext/providers/utils'
import {
  Alert,
  ProviderBaseUrlInput,
  SpeechPlayground,
  SpeechProviderSettings,
} from '@proj-airi/stage-ui/components'
import { useSpeechStore } from '@proj-airi/stage-ui/stores/modules/speech'
import { useProvidersStore } from '@proj-airi/stage-ui/stores/providers'
import { Button, FieldInput } from '@proj-airi/ui'
import { useDebounceFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const VITE_DEEPSEEK_BASE_URL = import.meta.env.VITE_DEEPSEEK_BASE_URL as string | undefined
const ENV_VOLCENGINE_SPEECH_BASE_URL = import.meta.env.VITE_VOLCENGINE_SPEECH_BASE_URL as string | undefined

const { t } = useI18n()
const providerId = 'volcengine'
const defaultModel = 'v1'

const speechStore = useSpeechStore()
const providersStore = useProvidersStore()
const { providers } = storeToRefs(providersStore)

const providerMetadata = computed(() => providersStore.getProviderMetadata(providerId))

// 仅配置 Base URL 即可；可从环境变量 VITE_VOLCENGINE_SPEECH_BASE_URL 读取，此处填写会覆盖。
const baseUrl = computed({
  get: () => (providers.value[providerId]?.baseUrl as string | undefined)?.trim()
    || (providerMetadata.value?.defaultOptions?.()?.baseUrl as string | undefined)
    || '',
  set: (value: string) => {
    if (!providers.value[providerId])
      providers.value[providerId] = {}
    providers.value[providerId].baseUrl = value || ENV_VOLCENGINE_SPEECH_BASE_URL || ''
  },
})

// 只有用户填写了 Base URL 才视为已配置（与配置验证成功一致）。
const apiKeyConfigured = computed(() => !!(providers.value[providerId]?.baseUrl as string)?.trim())

// 配置验证状态（与其它提供商一致的「配置验证成功」提示）
const isValidating = ref(0)
const isValid = ref(false)
const validationMessage = ref('')

async function runConfigValidation() {
  const meta = providersStore.getProviderMetadata(providerId)
  if (!meta)
    return
  isValidating.value++
  validationMessage.value = ''
  try {
    const config = providersStore.getProviderConfig(providerId) || {}
    const userEnteredBaseUrl = (config.baseUrl as string)?.trim() ?? ''
    if (!userEnteredBaseUrl) {
      isValid.value = false
      validationMessage.value = t('settings.pages.providers.provider.volcengine.speech.validation.baseUrlRequired')
      return
    }
    const result = await meta.validators.validateProviderConfig({ ...config, baseUrl: userEnteredBaseUrl })
    isValid.value = result.valid
    if (!result.valid)
      validationMessage.value = result.reason || ''
    else
      await speechStore.loadVoicesForProvider(providerId)
  }
  catch (err) {
    isValid.value = false
    validationMessage.value = err instanceof Error ? err.message : String(err)
  }
  finally {
    isValidating.value--
  }
}

const debouncedRunConfigValidation = useDebounceFn(runConfigValidation, 500)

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
  providersStore.initializeProvider(providerId)
  await runConfigValidation()
  if (providersStore.configuredProviders[providerId])
    await speechStore.loadVoicesForProvider(providerId)
})

watch(providers, () => {
  debouncedRunConfigValidation()
}, { deep: true })

const cloneName = ref('')
const cloneVoiceId = ref('')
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
      throw new Error(t('settings.pages.providers.provider.volcengine.speech.voiceClone.micNotSupported'))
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
        cloneStatus.value = t('settings.pages.providers.provider.volcengine.speech.voiceClone.recordingReady', { filename: file.name })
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
    cloneStatus.value = t('settings.pages.providers.provider.volcengine.speech.voiceClone.recordingInProgress')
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

/** 将 File 转为 base64 字符串（用于 JSON-RPC audio.data） */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      resolve(dataUrl.replace(/^data:[^;]+;base64,/, ''))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** 从文件名或 MIME 推断音频格式（如 webm, mp3, wav） */
function getAudioFormat(file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (ext)
    return ext
  const mime = file.type?.toLowerCase()
  if (mime?.includes('webm'))
    return 'webm'
  if (mime?.includes('mp3'))
    return 'mp3'
  if (mime?.includes('wav'))
    return 'wav'
  return 'webm'
}

async function handleStartVoiceClone() {
  if (!cloneFile.value) {
    cloneStatusTone.value = 'error'
    cloneStatus.value = t('settings.pages.providers.provider.volcengine.speech.voiceClone.selectFileFirst')
    return
  }

  try {
    cloneStatusTone.value = 'loading'
    cloneStatus.value = t('settings.pages.providers.provider.volcengine.speech.voiceClone.uploading')

    const audioData = await fileToBase64(cloneFile.value)
    const audioFormat = getAudioFormat(cloneFile.value)

    const body = {
      jsonrpc: '2.0',
      id: `voice-clone-${Date.now()}`,
      method: 'initialize',
      params: {
        name: 'voice_clone_train_v3',
        arguments: {
          speaker_id: cloneVoiceId.value.trim() || undefined,
          audio: {
            data: audioData,
            format: audioFormat,
            text: '', //  transcript，若接口必填可后续在 UI 增加输入
          },
          language: selectedLanguage.value,
          model_types: [0],
          ...(cloneName.value.trim() ? { resource_id: cloneName.value.trim() } : {}),
        },
      },
    }

    const response = await fetch(`${VITE_DEEPSEEK_BASE_URL}/mcp/volc-voiceclone`, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer AUTH-BOWONG777' },
      body: JSON.stringify(body),
    })

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(t('settings.pages.providers.provider.volcengine.speech.voiceClone.requestFailed', { status: response.status, statusText: response.statusText, text }))
    }

    let message = t('settings.pages.providers.provider.volcengine.speech.voiceClone.submitted')
    try {
      const data = await response.json() as any
      const resultId = data?.result?.speaker_id ?? data?.result?.resource_id ?? data?.id ?? data?.voiceId ?? data?.voiceType
      if (resultId) {
        cloneVoiceId.value = String(resultId)
        message = t('settings.pages.providers.provider.volcengine.speech.voiceClone.successWithId', { id: String(resultId) })
      }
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
    :show-advanced-section="false"
  >
    <!-- 左侧：仅配置 Base URL（可来自环境变量），下方为声音复刻 -->
    <template #basic-settings>
      <div flex="~ col gap-4">
        <ProviderBaseUrlInput
          v-model="baseUrl"
          :placeholder="ENV_VOLCENGINE_SPEECH_BASE_URL || ''"
          :description="ENV_VOLCENGINE_SPEECH_BASE_URL ? t('settings.pages.providers.provider.volcengine.speech.baseUrl.descriptionEnv') : t('settings.pages.providers.provider.volcengine.speech.baseUrl.descriptionOptional')"
        />
        <Alert v-if="!isValid && isValidating === 0 && validationMessage" type="error">
          <template #title>{{ t('settings.dialogs.onboarding.validationFailed') }}</template>
          <template #content>
            <div class="whitespace-pre-wrap break-all">{{ validationMessage }}</div>
          </template>
        </Alert>
        <Alert v-else-if="isValid && isValidating === 0" type="success">
          <template #title>{{ t('settings.dialogs.onboarding.validationSuccess') }}</template>
        </Alert>
      </div>
      <div flex="~ col gap-4">
        <div flex="~ col gap-4">
          <span class="text-[18px] font-medium text-[#808080] dark:text-neutral-50">
            {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.title') }}
          </span>
        </div>
      <div class="rounded-xl border border-neutral-200 bg-white/80 p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-900/40">
        
          <div class="mb-2 flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-medium text-neutral-900 dark:text-neutral-50">
                {{ cloneFile ? t('settings.pages.providers.provider.volcengine.speech.voiceClone.uploadDone') : t('settings.pages.providers.provider.volcengine.speech.voiceClone.title') }}
              </span>
            </div>
            <button
              v-if="cloneFile"
              type="button"
              class="text-xs text-primary-500 hover:text-primary-600 dark:text-primary-400"
              @click="triggerSelectCloneFile"
            >
              {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.reupload') }}
            </button>
          </div>
          <p class="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
            {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.description') }}
          </p>

          <template v-if="isRecording">
            <div class="flex flex-col items-center gap-4 py-6 text-center">
              <p class="text-sm text-neutral-500 dark:text-neutral-400">
                {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.recordingHint') }}
              </p>
              <p class="max-w-[520px] text-lg font-medium leading-relaxed text-neutral-900 dark:text-neutral-50">
                {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.recordingScript') }}
              </p>
              <Button
                size="lg"
                class="mt-2 px-8"
                @click="toggleMicRecording"
              >
                {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.finishRecording') }}
              </Button>
              <div class="mt-4 flex items-center gap-6 text-xs text-neutral-500 dark:text-neutral-400">
                <span>{{ recordingDurationText }}</span>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-xs text-primary-500 hover:text-primary-600 dark:text-primary-400"
                  @click="handleRestartRecording"
                >
                  <span class="i-solar:refresh-line-duotone" />
                  <span>{{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.rerecord') }}</span>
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
                {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.uploadVoice') }}
              </Button>
              <Button
                class="flex-1 justify-center"
                size="lg"
                variant="secondary"
                @click="toggleMicRecording"
              >
                {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.startRecording') }}
              </Button>
            </div>
            <p class="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
              {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.uploadFormats') }}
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
                  {{ t('settings.pages.providers.provider.volcengine.speech.voiceClone.durationSuggest') }}
                </span>
              </div>

              <FieldInput
                v-model="cloneVoiceId"
                :label="t('settings.pages.providers.provider.volcengine.speech.voiceClone.voiceIdLabel')"
                :description="t('settings.pages.providers.provider.volcengine.speech.voiceClone.voiceIdDescription')"
                :placeholder="t('settings.pages.providers.provider.volcengine.speech.voiceClone.voiceIdPlaceholder')"
              />

              <div class="flex flex-row gap-3">
                <Button
                  class="flex-1 justify-center"
                  variant="primary"
                  :disabled="cloneStatusTone === 'loading'"
                  @click="handleStartVoiceClone"
                >
                  {{ cloneStatusTone === 'loading' ? t('settings.pages.providers.provider.volcengine.speech.voiceClone.cloning') : t('settings.pages.providers.provider.volcengine.speech.voiceClone.startClone') }}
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
        :enable-custom-voice-id-input="true"
        :custom-voice-id="cloneVoiceId"
        :default-text="t('settings.pages.providers.provider.volcengine.speech.defaultTestText')"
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
