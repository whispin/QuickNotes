/**
 * Asking the model to skip its thinking phase.
 *
 * The app shows a model's reasoning as it streams (see ai.ts), but the answer
 * itself still waits for it. Measured with a screenshot of an easy problem,
 * switching thinking off took DeepSeek V4.1 Flash and GLM-4.5V from 4–28s to
 * 1–2s before the first character of the answer; models that do not think by
 * default are unaffected.
 *
 * The OpenAI chat body has no standard field for this and every platform
 * spells it differently, so the fields are merged into the outgoing request
 * body by a fetch wrapper. The same goes for 「思考强度」 (reasoning effort),
 * which only some platforms read, each in its own spelling.
 */

import type { ReasoningEffort } from '../shared/api-profile'

/** Hosts whose own spelling applies to every model; mirrors renderer lib/providers.ts */
const OPENROUTER_HOSTS = ['openrouter.ai']
const OPENAI_HOSTS = ['api.openai.com']
const DASHSCOPE_HOSTS = [
  'dashscope.aliyuncs.com',
  'dashscope-intl.aliyuncs.com',
  'dashscope-us.aliyuncs.com',
  'maas.aliyuncs.com'
]
const VOLCENGINE_HOSTS = ['volces.com', 'bytepluses.com']
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0'])
const MAGPIE_DEFAULT_PORT = '3425'

export type ThinkingGateway =
  | 'openrouter'
  | 'dashscope'
  | 'volcengine'
  | 'magpie'
  | 'openai'
  | 'generic'

/**
 * What a platform says when it refuses one of the fields below, whatever the
 * wording: OpenAI's `Unknown parameter: 'enable_thinking'`, SiliconFlow's
 * `does not support parameter \`enable_thinking\``, OpenRouter's `Reasoning is
 * mandatory for this endpoint`. SiliconFlow names `enable_thinking` even when
 * only `thinking` was sent, so the match covers every spelling rather than just
 * the ones sent.
 */
const THINKING_FIELD_ERROR = /thinking|reasoning|effort/i

/** The API Base URL's host and port; an empty URL means OpenAI itself (DEFAULT_API_BASE_URL) */
function parseEndpoint(baseURL: string): { host: string; port: string } {
  const url = baseURL.trim()
  if (!url) return { host: OPENAI_HOSTS[0], port: '' }
  try {
    const parsed = new URL(url)
    return {
      // Node keeps brackets around IPv6 hostnames (`[::1]`)
      host: parsed.hostname.toLowerCase().replace(/^\[|\]$/g, ''),
      port: parsed.port
    }
  } catch {
    return { host: '', port: '' }
  }
}

function onHosts(host: string, hosts: string[]): boolean {
  return hosts.some((h) => host === h || host.endsWith(`.${h}`))
}

/** Identify which gateway's thinking / effort parameter dialect applies */
export function detectThinkingGateway(baseURL: string): ThinkingGateway {
  const { host, port } = parseEndpoint(baseURL)
  if (onHosts(host, OPENROUTER_HOSTS)) return 'openrouter'
  if (onHosts(host, DASHSCOPE_HOSTS)) return 'dashscope'
  if (onHosts(host, VOLCENGINE_HOSTS)) return 'volcengine'
  if ((LOOPBACK_HOSTS.has(host) && port === MAGPIE_DEFAULT_PORT) || host === 'magpie.local') {
    return 'magpie'
  }
  if (onHosts(host, OPENAI_HOSTS)) return 'openai'
  return 'generic'
}

/** The request-body fields that turn thinking off for this platform and model */
export function thinkingOffFields(baseURL: string, model: string): Record<string, unknown> {
  switch (detectThinkingGateway(baseURL)) {
    case 'openrouter':
      // OpenRouter translates its own field for whichever model it routes to
      return { reasoning: { enabled: false } }
    case 'dashscope':
      // Alibaba Cloud Bailian / DashScope compatible mode uses `enable_thinking`
      return { enable_thinking: false }
    case 'volcengine':
      // Volcengine Ark / BytePlus ModelArk uses `thinking.type`
      return { thinking: { type: 'disabled' } }
    case 'magpie':
    case 'openai':
      // Magpie translates OpenAI's unified `reasoning_effort` for whichever upstream it routes to;
      // OpenAI rejects every field it does not know, so both send only `reasoning_effort`
      return { reasoning_effort: 'none' }
    case 'generic':
      // A proxy serving GPT/o-series models under their own names behaves like OpenAI
      if (/^(gpt-|o\d)/i.test(model)) return { reasoning_effort: 'none' }
      // DeepSeek, Zhipu, SiliconFlow and local servers read `thinking` or `enable_thinking`,
      // and each ignores the other's, so both go along
      return { thinking: { type: 'disabled' }, enable_thinking: false }
  }
}

/**
 * The request-body fields that ask for this reasoning effort:
 * - OpenRouter translates `reasoning.effort` for whichever model it routes to
 * - DashScope pairs `enable_thinking: true` with `reasoning_effort` so hybrid-thinking models turn it on
 * - Volcengine Ark pairs `thinking: { type: 'enabled' }` with `reasoning_effort` (omitting it can error or stay off)
 * - Magpie, OpenAI and generic OpenAI-compatible endpoints read top-level `reasoning_effort`
 *
 * A platform that rejects the field gets the request again without it (see below).
 */
export function reasoningEffortFields(
  baseURL: string,
  effort: Exclude<ReasoningEffort, ''>
): Record<string, unknown> {
  switch (detectThinkingGateway(baseURL)) {
    case 'openrouter':
      return { reasoning: { effort } }
    case 'dashscope':
      return { enable_thinking: true, reasoning_effort: effort }
    case 'volcengine':
      return { thinking: { type: 'enabled' }, reasoning_effort: effort }
    case 'magpie':
    case 'openai':
    case 'generic':
      return { reasoning_effort: effort }
  }
}

/** Fields + platform + model combinations that were refused; sent without them for the rest of the session */
const refused = new Set<string>()

/**
 * A fetch that merges `fieldsFor(model)` into each chat request body. A model
 * that refuses them — a thinking-only model, or a platform that rejects
 * unknown fields — gets the request again without them, so the setting can
 * slow a request down once but never make it fail. `onRefused` fires on that
 * first refusal only. `kind` keeps one setting's refusals apart from another's
 */
function createExtraFieldsFetch(
  kind: string,
  baseURL: string,
  fieldsFor: (model: string) => Record<string, unknown>,
  onRefused: (model: string) => void,
  transport: typeof fetch
): typeof fetch {
  return async (input, init) => {
    let body: unknown
    try {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    } catch {
      body = undefined
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return transport(input, init)

    const model = String((body as { model?: unknown }).model ?? '')
    const key = `${kind}\n${baseURL.trim()}\n${model}`
    if (refused.has(key)) return transport(input, init)

    const response = await transport(input, {
      ...init,
      body: JSON.stringify({ ...body, ...fieldsFor(model) })
    })
    if (response.status !== 400 && response.status !== 422) return response
    const detail = await response
      .clone()
      .text()
      .catch(() => '')
    if (!THINKING_FIELD_ERROR.test(detail)) return response

    refused.add(key)
    onRefused(model)
    return transport(input, init)
  }
}

/** 「关闭思考」: adds the thinking-off fields, see createExtraFieldsFetch() */
export function createThinkingOffFetch(
  baseURL: string,
  onRefused: (model: string) => void,
  transport: typeof fetch = fetch
): typeof fetch {
  return createExtraFieldsFetch(
    'thinking-off',
    baseURL,
    (model) => thinkingOffFields(baseURL, model),
    onRefused,
    transport
  )
}

/** 「思考强度」: adds the reasoning-effort fields, see createExtraFieldsFetch() */
export function createReasoningEffortFetch(
  baseURL: string,
  effort: Exclude<ReasoningEffort, ''>,
  onRefused: (model: string) => void,
  transport: typeof fetch = fetch
): typeof fetch {
  return createExtraFieldsFetch(
    `effort-${effort}`,
    baseURL,
    () => reasoningEffortFields(baseURL, effort),
    onRefused,
    transport
  )
}
