import { createOpenAI } from '@xsai-ext/providers/create'
import { z } from 'zod'

import { createOpenAICompatibleValidators } from '../../validators/openai-compatible'
import { defineProvider } from '../registry'

const ENV_GATEWAY_AI_BASE_URL = import.meta.env.VITE_GATEWAY_AI_BASE_URL as string | undefined

// API Key 由后端代理携带，前端仅配置 Base URL，不展示 API Key 输入框
const gatewayAIConfigSchema = z.object({
  baseUrl: z
    .string('Base URL')
    .default(ENV_GATEWAY_AI_BASE_URL ?? ''),
})

type GatewayAIConfig = z.input<typeof gatewayAIConfigSchema>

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
    const baseUrl = (config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL) ?? ''
    return createOpenAI('', baseUrl)
  },

  validationRequiredWhen(config) {
    const baseUrl = config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL
    // 只要 Base URL 存在就触发校验，API Key 由后端代理处理
    return !!baseUrl
  },
  validators: {
    ...createOpenAICompatibleValidators({
      checks: ['connectivity', 'model_list', 'chat_completions'],
      requireApiKey: false,
    }),
  },
})

