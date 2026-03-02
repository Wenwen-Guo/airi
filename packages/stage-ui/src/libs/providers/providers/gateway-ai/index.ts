import { createOpenAI } from '@xsai-ext/providers/create'
import { z } from 'zod'

import { createOpenAICompatibleValidators } from '../../validators/openai-compatible'
import { defineProvider } from '../registry'

const ENV_GATEWAY_AI_API_KEY = import.meta.env.VITE_GATEWAY_AI_API_KEY as string | undefined
const ENV_GATEWAY_AI_BASE_URL = import.meta.env.VITE_GATEWAY_AI_BASE_URL as string | undefined
console.log('ENV_GATEWAY_AI_API_KEY',import.meta.env.VITE_GATEWAY_AI_API_KEY);
console.log('ENV_GATEWAY_AI_BASE_URL',import.meta.env.VITE_GATEWAY_AI_BASE_URL);

const gatewayAIConfigSchema = z.object({
  apiKey: z
    .string('API Key')
    .default(ENV_GATEWAY_AI_API_KEY ?? ''),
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
    const apiKey = (config.apiKey?.trim() || ENV_GATEWAY_AI_API_KEY) ?? ''
    const baseUrl = (config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL) ?? ''
    return createOpenAI(apiKey, baseUrl)
  },

  validationRequiredWhen(config) {
    const apiKey = config.apiKey?.trim() || ENV_GATEWAY_AI_API_KEY
    const baseUrl = config.baseUrl?.trim() || ENV_GATEWAY_AI_BASE_URL
    return !!apiKey && !!baseUrl
  },
  validators: {
    ...createOpenAICompatibleValidators({
      checks: ['connectivity', 'model_list', 'chat_completions'],
    }),
  },
})

