import type { StreamTranscriptionDelta, StreamTranscriptionResult } from '@xsai/stream-transcription'

// 流式识别默认从 .env 的 VITE_VOLCENGINE_* 读取（Vite 仅向客户端暴露 VITE_ 前缀变量）
function trimEnv(s: string | undefined): string {
  if (s == null || typeof s !== 'string') return ''
  return s.trim().replace(/^\s*["']|["']\s*$/g, '').trim()
}
const ENV_VOLCENGINE_API_KEY = trimEnv(import.meta.env.VITE_VOLCENGINE_API_KEY as string | undefined)
const ENV_VOLCENGINE_APP_ID = trimEnv(import.meta.env.VITE_VOLCENGINE_APP_ID as string | undefined)
export interface VolcengineRealtimeSpeechExtraOptions {
  appid?: string
  accessKey?: string
  cluster?: string
  workflow?: string
  language?: string
  abortSignal?: AbortSignal
}

export interface VolcengineStreamTranscriptionOptions extends VolcengineRealtimeSpeechExtraOptions {
  inputAudioStream: ReadableStream<ArrayBuffer>
}

async function getVolcJwtToken(appid: string, accessKey: string): Promise<string> {
  const endpoint = typeof window === 'undefined'
    ? 'https://openspeech.bytedance.com/api/v1/sts/token'
    : '/api/v1/sts/token'

  // 火山引擎文档：Authorization 为 "Bearer;" + token，分号后无空格
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer;${accessKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      appid,
      duration: 30000, 
    }),
  })

  const bodyText = await res.text()
  if (!res.ok) {
    throw new Error(
      `Volcengine STS token 请求失败: HTTP ${res.status}。${bodyText ? ` 响应: ${bodyText.slice(0, 200)}` : ''}`,
    )
  }

  let json: { jwt_token?: string }
  try {
    json = JSON.parse(bodyText) as { jwt_token?: string }
  }
  catch {
    throw new Error(`Volcengine STS 响应非 JSON: ${bodyText.slice(0, 200)}`)
  }
  if (!json.jwt_token)
    throw new Error(`Volcengine STS 响应缺少 jwt_token。响应: ${bodyText.slice(0, 200)}`)

  return json.jwt_token
}

function buildFullUrl(url: string, auth: Record<string, string>): string {
  const arr: string[] = []
  for (const key in auth)
    arr.push(`${key}=${encodeURIComponent(auth[key])}`)

  return `${url}?${arr.join('&')}`
}

export function streamVolcengineTranscription(
  options: VolcengineStreamTranscriptionOptions,
): StreamTranscriptionResult {
  const {
    cluster: optionsCluster,
    workflow = 'audio_in,resample,partition,vad,fe,decode,nlu_punctuate',
    language,
    inputAudioStream,
    abortSignal,
  } = options
  const appidFromOptions = typeof options.appid === 'string' ? options.appid.trim() : ''
  const accessKeyFromOptions = typeof options.accessKey === 'string' ? options.accessKey.trim() : ''
  const clusterFromOptions = typeof optionsCluster === 'string' ? optionsCluster.trim() : ''

  const appid = appidFromOptions || (ENV_VOLCENGINE_APP_ID) || ''
  const accessKey = accessKeyFromOptions || (ENV_VOLCENGINE_API_KEY) || ''
  const cluster = clusterFromOptions || 'volcengine_streaming_common'

  if (import.meta.env?.DEV) {
    const fromEnv = !appidFromOptions && !accessKeyFromOptions && !clusterFromOptions
    console.log(
      '[Volc ASR] 配置来源:',
      fromEnv ? '环境变量 (.env)' : '设置页',
      '| appid:',
      appid ? `${appid.slice(0, 4)}***` : '(空)',
      '| cluster:',
      (cluster) || '(空)',
    )
  }

  // 兼容文件输入：如果上游传的是 file（设置页 Playground），自动转成 ReadableStream
  let audioStream: ReadableStream<ArrayBuffer> | undefined = inputAudioStream
  if (!audioStream && (options as any).file instanceof Blob)
    audioStream = (options as any).file.stream() as ReadableStream<ArrayBuffer>

  let textResolve!: (value: string | PromiseLike<string>) => void
  let textReject!: (reason?: unknown) => void

  const text = new Promise<string>((resolve, reject) => {
    textResolve = resolve
    textReject = reject
  })

  let textController: ReadableStreamDefaultController<string> | undefined

  const fullStream = new ReadableStream<StreamTranscriptionDelta>({
    start(controller) {
      void run(controller)
    },
  })

  const textStream = new ReadableStream<string>({
    start(controller) {
      textController = controller
    },
  })

  async function run(fullController: ReadableStreamDefaultController<StreamTranscriptionDelta>) {
    const decoder = new TextDecoder()

    let accumulatedText = ''
    let lastText = ''

    let ws: WebSocket | null = null
    let reader: ReadableStreamDefaultReader<ArrayBuffer> | null = null
    let stopped = false
    let finished = false
    /** 本端主动关闭（如用户停止、音频流结束）时置为 true，onclose 时视为正常结束不报错 */
    let closedByUs = false

    const closeAll = (error?: unknown) => {
      if (finished)
        return
      finished = true

      let normalizedError: Error | null = null
      if (error) {
        if (error instanceof Error) {
          normalizedError = error
        }
        else if (typeof error === 'string') {
          normalizedError = new Error(error)
        }
        else if (typeof error === 'object' && error) {
          const anyErr = error as any
          if (typeof anyErr.code === 'number') {
            const reason = typeof anyErr.reason === 'string' ? anyErr.reason : ''
            normalizedError = new Error(`Volc WS closed: ${anyErr.code}${reason ? ` ${reason}` : ''}`)
          }
          else if (typeof anyErr.type === 'string') {
            normalizedError = new Error(`Volc WS event: ${anyErr.type}`)
          }
          else {
            normalizedError = new Error(String(error))
          }
        }
        else {
          normalizedError = new Error(String(error))
        }
      }

      if (normalizedError) {
        try {
          fullController.error(normalizedError)
        }
        catch {}
        try {
          textController?.error(normalizedError)
        }
        catch {}
        textReject(normalizedError)
      }
      else {
        if (accumulatedText)
          console.log('[Volc ASR] 识别结果:', accumulatedText)
        try {
          fullController.close()
        }
        catch {}
        try {
          textController?.close()
        }
        catch {}
        textResolve(accumulatedText)
      }
    }

    try {
      const appIdTrimmed = (appid).trim()
      const accessKeyTrimmed = (accessKey).trim()
      const clusterTrimmed = (cluster ?? '').trim()

      if (!appIdTrimmed || !accessKeyTrimmed || !clusterTrimmed)
        throw new Error('Volcengine ASR configuration is incomplete. Please ensure VITE_VOLCENGINE_APP_ID, VITE_VOLCENGINE_API_KEY and Cluster are configured.')

      const jwt = await getVolcJwtToken(appIdTrimmed, accessKeyTrimmed)

      if (abortSignal?.aborted) {
        console.log('[Volc ASR] 已在获取 token 期间被用户停止，跳过建连')
        throw abortSignal.reason ?? new DOMException('Aborted', 'AbortError')
      }

      const url = buildFullUrl('wss://openspeech.bytedance.com/api/v2/asr', {
        appid: appIdTrimmed,
        token: jwt,
        cluster: clusterTrimmed,
      })

      const logUrl = url.replace(/token=[^&]+/, 'token=***')
      console.log('[Volc ASR] 正在连接', logUrl, '— 在 Network 的 WS 里点开每条，看「请求网址」是否包含 openspeech.bytedance.com')
      ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'

      if (abortSignal) {
        if (abortSignal.aborted)
          throw abortSignal.reason ?? new DOMException('Aborted', 'AbortError')

        abortSignal.addEventListener('abort', () => {
          stopped = true
          closedByUs = true
          try {
            ws?.close()
          }
          catch {}
        }, { once: true })
      }

      ws.onopen = () => {
        console.log('[Volc ASR] WebSocket 连接成功')
        const reqid = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`

        const config: any = {
          app: {
            appid: appIdTrimmed,
            token: jwt,
            cluster: clusterTrimmed,
          },
          user: {
            uid: 'airi-user',
          },
          audio: {
            format: 'pcm',
            rate: 16000,
            bits: 16,
            channel: 1,
          },
          request: {
            reqid,
            workflow,
            sequence: 1,
          },
        }

        if (language)
          config.audio.language = language

        // 首条必须为文本帧（JSON），与 byted-ailab-speech-sdk / 火山文档一致；音频后续用二进制帧发送
        ws!.send(JSON.stringify(config))

        if (!audioStream)
          throw new Error('Volcengine streaming transcription requires an audio stream.')

        reader = audioStream.getReader()

        let firstChunkSent = false
        const pump = async () => {
          try {
            while (!stopped) {
              const { done, value } = await reader!.read()
              if (done || !ws || ws.readyState !== WebSocket.OPEN)
                break

              if (value) {
                if (!firstChunkSent) {
                  firstChunkSent = true
                  console.log('[Volc ASR] 开始发送音频数据')
                }
                ws.send(value)
              }
            }
            if (import.meta.env?.DEV && !firstChunkSent)
              console.warn('[Volc ASR] 音频流已结束且未发送过任何音频数据，请检查麦克风是否被占用、输入电平是否大于 0')
          }
          catch (error) {
            if (!stopped)
              closeAll(error)
          }
          finally {
            closedByUs = true
            if (import.meta.env?.DEV)
              console.log('[Volc ASR] 音频流结束，关闭 WebSocket 连接')
            try {
              ws?.close()
            }
            catch {}
          }
        }

        void pump()
      }

      ws.onmessage = (event) => {
        try {
          const dataStr = typeof event.data === 'string'
            ? event.data
            : decoder.decode(event.data as ArrayBuffer)

          const payload = JSON.parse(dataStr) as any
          const result = payload.result
          if (!result)
            return

          const textValue: string = result.text ?? ''
          const utterances: any[] = Array.isArray(result.utterances) ? result.utterances : []
          const lastUtterance = utterances[utterances.length - 1]
          const isFinalSentence = !!lastUtterance?.definite

          let delta = ''
          if (textValue.startsWith(lastText))
            delta = textValue.slice(lastText.length)
          else
            delta = textValue

          if (delta) {
            accumulatedText = textValue
            lastText = textValue
            console.log('[Volc ASR]', delta)

            const chunk: StreamTranscriptionDelta = {
              type: 'transcript.text.delta',
              delta,
            }

            fullController.enqueue(chunk)
            textController?.enqueue(delta)
          }

          if (isFinalSentence) {
            const doneChunk: StreamTranscriptionDelta = {
              type: 'transcript.text.done',
              delta: '',
            }
            fullController.enqueue(doneChunk)
          }
        }
        catch (error) {
          closeAll(error)
        }
      }

      ws.onerror = (event) => {
        console.error(
          '[Volc ASR] WebSocket 连接/通信失败',
          event,
          '— 请检查 App ID / API 密钥 / Cluster 是否与火山控制台一致；若网络里在点击停止后才看到 /api/v1/sts/token，是因请求在点击开始时已发出、响应在停止后返回。',
        )
        if (!stopped)
          closeAll(event)
      }

      ws.onclose = (event) => {
        stopped = true
        void reader?.cancel().catch(() => {})
        // 本端主动关闭（用户停止 / 音频流结束）视为正常结束，不向业务层报错
        if (closedByUs) {
          console.log('[Volc ASR] WebSocket 已正常关闭')
          closeAll()
        }
        else {
          const reason = event.reason || '(无原因)'
          console.error(
            '[Volc ASR] WebSocket 异常关闭',
            `code=${event.code}`,
            `reason=${reason}`,
            '— 常见原因：鉴权失败(检查 appid/accessKey/cluster)、Cluster 与应用不匹配、或网络/代理拦截。',
          )
          closeAll(event)
        }
      }
    }
    catch (error) {
      closeAll(error)
    }
  }

  return {
    fullStream,
    text,
    textStream,
  }
}

