/**
 * Cliente mínimo da API Gemini (generativelanguage.googleapis.com). A chave vai SOMENTE no cabeçalho
 * `x-goog-api-key` (nunca na URL) e nunca aparece em mensagens de erro nem em logs.
 */
import { kvGet, kvSet } from '@/storage/db'

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'

export type GeminiErrorKind = 'auth' | 'quota' | 'network' | 'timeout' | 'model' | 'bad-response' | 'blocked' | 'unknown'
export class GeminiError extends Error {
  /** etapa em que falhou (só no teste da chave) */
  step?: string
  constructor(public kind: GeminiErrorKind, message: string, public status?: number) {
    super(message)
  }
}

/** Mensagem curta, em português, para mostrar ao usuário. */
export function describeError(e: unknown): string {
  if (e instanceof GeminiError) {
    switch (e.kind) {
      case 'auth': return 'chave recusada pelo Google'
      case 'quota': return 'limite gratuito do Gemini atingido'
      case 'network': return 'sem conexão com o Gemini'
      case 'timeout': return 'o Gemini demorou demais'
      case 'model': return 'nenhum modelo Flash disponível para a sua chave'
      case 'blocked': return 'o Gemini recusou o conteúdo'
      case 'bad-response': return 'resposta inválida do Gemini'
    }
  }
  return 'erro ao falar com o Gemini'
}

export interface GeminiDeps {
  fetch: typeof fetch
  timeoutMs: number
  now: () => number
}
export const defaultGeminiDeps = (over: Partial<GeminiDeps> = {}): GeminiDeps => ({ fetch: (...a) => fetch(...a), timeoutMs: 25_000, now: () => Date.now(), ...over })

async function call(url: string, key: string, init: RequestInit & { body?: string }, deps: GeminiDeps, signal?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), deps.timeoutMs)
  const onAbort = () => ctrl.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await deps.fetch(url, { ...init, headers: { 'x-goog-api-key': key, ...(init.body ? { 'content-type': 'application/json' } : {}) }, signal: ctrl.signal })
    if (res.ok) return await res.json()
    let apiMsg = ''
    try {
      const j = (await res.json()) as { error?: { message?: string; status?: string } }
      apiMsg = `${j.error?.status ?? ''} ${j.error?.message ?? ''}`
    } catch {
      /* corpo vazio */
    }
    const m = apiMsg.toLowerCase()
    if (res.status === 429 || m.includes('resource_exhausted') || m.includes('quota')) throw new GeminiError('quota', 'limite', res.status)
    if (res.status === 401 || res.status === 403 || m.includes('api key not valid') || m.includes('api_key_invalid') || m.includes('permission_denied')) throw new GeminiError('auth', 'chave', res.status)
    if (res.status === 404) throw new GeminiError('model', 'modelo', 404)
    if (res.status === 400) throw new GeminiError(m.includes('key') ? 'auth' : 'bad-response', 'pedido recusado', 400)
    throw new GeminiError('unknown', `HTTP ${res.status}`, res.status)
  } catch (e) {
    if (e instanceof GeminiError) throw e
    if (signal?.aborted) throw e
    if (ctrl.signal.aborted) throw new GeminiError('timeout', 'tempo esgotado')
    throw new GeminiError('network', 'sem rede')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

interface ModelInfo {
  name: string
  supportedGenerationMethods?: string[]
}

/** Escolhe o Flash estável mais recente: gemini-<versão>-flash (sem lite/preview/exp). */
export function pickFlashModel(models: ModelInfo[]): string | null {
  const ok = models.filter((m) => (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''))
  const stable = ok
    .map((n) => ({ n, m: n.match(/^gemini-(\d+(?:\.\d+)?)-flash$/) }))
    .filter((x) => x.m)
    .sort((a, b) => parseFloat(b.m![1]) - parseFloat(a.m![1]))
  if (stable.length) return stable[0].n
  if (ok.includes('gemini-flash-latest')) return 'gemini-flash-latest'
  const anyFlash = ok.filter((n) => /flash/.test(n) && !/(lite|image|tts|live|audio|thinking|embedding)/.test(n))
  const nonPreview = anyFlash.filter((n) => !/(preview|exp)/.test(n))
  return (nonPreview[0] ?? anyFlash[0]) || null
}

const MODEL_KEY = 'gemini-model'
const MODEL_TTL = 7 * 86400_000

export async function listModels(key: string, deps = defaultGeminiDeps(), signal?: AbortSignal): Promise<ModelInfo[]> {
  const out: ModelInfo[] = []
  let token = ''
  for (let i = 0; i < 4; i++) {
    const j = (await call(`${GEMINI_BASE}/models?pageSize=100${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, key, { method: 'GET' }, deps, signal)) as { models?: ModelInfo[]; nextPageToken?: string }
    out.push(...(j.models ?? []))
    if (!j.nextPageToken) break
    token = j.nextPageToken
  }
  return out
}

/** Modelo em uso (descoberto pela própria chave e guardado por 7 dias; refeito se der 404). */
export async function resolveModel(key: string, deps = defaultGeminiDeps(), opts: { force?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  if (!opts.force) {
    const c = await kvGet<{ name: string; at: number }>(MODEL_KEY).catch(() => undefined)
    if (c && deps.now() - c.at < MODEL_TTL) return c.name
  }
  const name = pickFlashModel(await listModels(key, deps, opts.signal))
  if (!name) throw new GeminiError('model', 'sem modelo')
  await kvSet(MODEL_KEY, { name, at: deps.now() }).catch(() => {})
  return name
}

export interface GenerateOpts {
  system: string
  user: string
  schema?: unknown
  maxOutputTokens?: number
  signal?: AbortSignal
}

/** Chama generateContent e devolve o JSON da resposta (texto → objeto). */
export async function generateJson(key: string, model: string, o: GenerateOpts, deps = defaultGeminiDeps()): Promise<unknown> {
  const body = {
    systemInstruction: { parts: [{ text: o.system }] },
    contents: [{ role: 'user', parts: [{ text: o.user }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: o.maxOutputTokens ?? 8192, ...(o.schema ? { responseSchema: o.schema } : {}) },
  }
  const r = (await call(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, key, { method: 'POST', body: JSON.stringify(body) }, deps, o.signal)) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
    promptFeedback?: { blockReason?: string }
  }
  if (r.promptFeedback?.blockReason) throw new GeminiError('blocked', 'bloqueado')
  const cand = r.candidates?.[0]
  const text = cand?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text) throw new GeminiError(cand?.finishReason === 'SAFETY' ? 'blocked' : 'bad-response', 'vazio')
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new GeminiError('bad-response', 'json')
  }
}

export interface TestReport {
  model: string
  ms: number
}

/**
 * Teste da chave, em poucas etapas e com prazo curto. Tenta direto o alias "gemini-flash-latest" (1 chamada);
 * só lista os modelos se ele não existir para a chave. Em caso de erro, GeminiError.step diz onde parou.
 */
export async function testKey(key: string, deps = defaultGeminiDeps({ timeoutMs: 15_000 })): Promise<TestReport> {
  const t0 = deps.now()
  const tag = (e: unknown, step: string): never => {
    if (e instanceof GeminiError) e.step = step
    throw e
  }
  const ping = (model: string) => generateJson(key, model, { system: 'Responda apenas com o JSON {"ok":true}.', user: 'teste', maxOutputTokens: 32 }, deps)
  let model = 'gemini-flash-latest'
  try {
    await ping(model)
  } catch (e) {
    if (!(e instanceof GeminiError) || e.kind !== 'model') return tag(e, 'chamada de teste')
    try {
      model = await resolveModel(key, deps, { force: true })
    } catch (e2) {
      return tag(e2, 'lista de modelos')
    }
    try {
      await ping(model)
    } catch (e3) {
      return tag(e3, 'chamada de teste')
    }
  }
  await kvSet(MODEL_KEY, { name: model, at: deps.now() }).catch(() => {})
  return { model, ms: deps.now() - t0 }
}
