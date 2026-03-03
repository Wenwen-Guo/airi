import { createOpenAI } from '@xsai-ext/providers/create'
import type { ModelInfo } from '../../types'

import { z } from 'zod'

import { defineProvider } from '../registry'

const VITE_DEEPSEEK_BASE_URL = import.meta.env.VITE_DEEPSEEK_BASE_URL as string | undefined
const VITE_DEEPSEEK_API_KEY = import.meta.env.VITE_DEEPSEEK_API_KEY as string | undefined
// API Key 由后端代理携带，前端仅配置 Base URL，不展示 API Key 输入框
const gatewayAIConfigSchema = z.object({
  apiKey: z
  .string('API Key').optional().default(VITE_DEEPSEEK_API_KEY ?? ''),
  baseUrl: z
    .string('Base URL')
    .default(VITE_DEEPSEEK_BASE_URL ?? ''),
})

type GatewayAIConfig = z.input<typeof gatewayAIConfigSchema>

const gatewayAIDefaultModels: ModelInfo[] = [
  {
    id: 'doubao-seed-2-0-lite-260215',
    name: 'Doubao Seed 2.0 Lite (260215)',
    provider: 'gateway-ai',
    description: '',
  },
]

export const providerGatewayAI = defineProvider<GatewayAIConfig>({
  id: 'gateway-ai',
  name: 'Gateway AI',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.gateway-ai.title'),
  description: 'Custom OpenAI-compatible Gateway.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.gateway-ai.description'),
  tasks: ['chat'],
  icon: 'i-lobe-icons:openai',

  createProviderConfig: ({ t }) => gatewayAIConfigSchema.extend({
    apiKey: gatewayAIConfigSchema.shape.apiKey.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.placeholder'),
      type: 'password',
    }),
    baseUrl: gatewayAIConfigSchema.shape.baseUrl.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.placeholder'),
    }),
  }),
  createProvider(config) {
    const apiKey = (config.apiKey ?? VITE_DEEPSEEK_API_KEY ?? '').trim()
    const baseUrl = (config.baseUrl ?? VITE_DEEPSEEK_BASE_URL ?? '').trim()
    return createOpenAI(apiKey, baseUrl)
  },

  // NOTICE:
  // 1. 这里显式声明 listModels，避免校验逻辑和运行时通过 /models 自动探测模型，
  //    从而对不暴露 /models 的网关（例如自建 Azure/OpenAI 网关）的后端产生 404。
  // 2. 实际使用时你可以在网关层固定模型为 `doubao-seed-2-0-lite-260215`，
  //    前端只负责选择这个占位模型，不再关心真实模型列表。
  extraMethods: {
    async listModels(_config) {
      try {
        const response = await fetch(`${VITE_DEEPSEEK_BASE_URL}/api/v1/models`)
        if (!response.ok)
          return gatewayAIDefaultModels

        const payload = await response.json() as { data?: Array<{ id: string, name?: string, description?: string }> }
        const models = Array.isArray(payload.data) ? payload.data : []
        if (!models.length)
          return gatewayAIDefaultModels

        return models.map((model) => {
          return {
            id: model.id,
            name: model.name || model.id,
            provider: 'gateway-ai',
            description: model.description || '',
          } satisfies ModelInfo
        })
      }
      catch {
        return gatewayAIDefaultModels
      }
    },
  },
  // 校验基础 URL 是否存在
  validationRequiredWhen(config) {
    const baseUrl = config.baseUrl?.trim() || (VITE_DEEPSEEK_BASE_URL)
    return !!baseUrl
  },
  validators: {
    // 只做本地与基础 URL 的格式校验，不假设 OpenAI 兼容，也不做任何自动联网探测。
    validateConfig: [
      ({ t }) => ({
        id: 'gateway-ai:check-config',
        name: t('settings.pages.providers.catalog.edit.validators.openai-compatible.check-config.title'),
        async validator(config) {
          const errors: Array<{ error: unknown }> = []
          const raw = (config.baseUrl as string).toString().trim()

          if (!raw)
            errors.push({ error: new Error('Base URL is required.') })

          if (raw) {
            try {
              const parsed = new URL(raw)
              if (!parsed.host)
                errors.push({ error: new Error('Base URL is not absolute. Check your input.') })
            }
            catch {
              errors.push({ error: new Error('Base URL is invalid. It must be an absolute URL.') })
            }
          }

          return {
            errors,
            reason: errors.length > 0 ? errors.map(e => (e.error as Error).message).join(', ') : '',
            reasonKey: '',
            valid: errors.length === 0,
          }
        },
      }),
    ],
    // 不提供任何 provider 级别校验，避免在应用启动、设置变更等时机自动请求网关。
    validateProvider: [],
  },
})

