import type { ChatProvider } from '@xsai-ext/providers/utils'
import type { ModelInfo } from '../../types'

import { z } from 'zod'

import { defineProvider } from '../registry'

const ENV_GATEWAY_AI_BASE_URL = import.meta.env.VITE_GATEWAY_AI_BASE_URL as string | undefined

// API Key 由后端代理携带，前端仅配置 Base URL，不展示 API Key 输入框
const gatewayAIConfigSchema = z.object({
  baseUrl: z
    .string('Base URL')
    .default(ENV_GATEWAY_AI_BASE_URL ?? ''),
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
    baseUrl: gatewayAIConfigSchema.shape.baseUrl.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.placeholder'),
    }),
  }),
  createProvider(config) {
    const rawBaseUrl = (config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL || '').trim()

    if (!rawBaseUrl)
      throw new Error('Gateway AI base URL is required.')

    const targetUrl = rawBaseUrl

    const provider: ChatProvider = {
      chat(model: string) {
        return {
          // 对外暴露给 AIRI 的标识仍然是用户配置的 URL，方便在调试信息中查看。
          baseURL: targetUrl,
          apiKey: '',
          headers: {},
          model,
          /**
           * NOTICE:
           * - @xsai/stream-text 默认会在 baseURL 后拼接 `/chat/completions`，
           *   但 Gateway AI 的后端只接受裸路径（例如 `/gateway-ai`）。
           * - 这里通过自定义 fetch 完全忽略传入的 URL，直接把请求转发到
           *   用户配置的 Gateway AI 地址，从而避免任何尾缀。
           */
          async fetch(_input: RequestInfo | URL, init?: RequestInit) {
            return fetch(targetUrl, init)
          },
        } as any
      },
    }

    return provider
  },

  // NOTICE:
  // 1. 这里显式声明 listModels，避免校验逻辑和运行时通过 /models 自动探测模型，
  //    从而对不暴露 /models 的网关（例如自建 Azure/OpenAI 网关）的后端产生 404。
  // 2. 实际使用时你可以在网关层固定模型为 `doubao-seed-2-0-lite-260215`，
  //    前端只负责选择这个占位模型，不再关心真实模型列表。
  extraMethods: {
    async listModels(_config) {
      try {
        const response = await fetch('https://ai.bowong.cc/api/v1/models')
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

  validationRequiredWhen(config) {
    const baseUrl = config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL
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
          const raw = (config.baseUrl ?? ENV_GATEWAY_AI_BASE_URL ?? '').toString().trim()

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

