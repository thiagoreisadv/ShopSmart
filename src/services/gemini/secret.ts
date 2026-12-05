/**
 * Chave da API do Gemini: guardada SOMENTE no IndexedDB deste aparelho (área "secret:"), nunca em localStorage,
 * backup, exportação, URL ou log. Nenhuma função aqui devolve a chave para exibição: use maskKey().
 */
import { kvDelete, kvGet, kvSet } from '@/storage/db'

const KEY = 'secret:gemini-key'
let cache: string | null | undefined

export async function getGeminiKey(): Promise<string | null> {
  if (cache !== undefined) return cache
  try {
    cache = (await kvGet<string>(KEY)) ?? null
  } catch {
    cache = null
  }
  return cache
}

/** Valida só o formato básico (sem chamar a rede). */
export function looksLikeKey(k: string): boolean {
  return /^[A-Za-z0-9_-]{20,80}$/.test(k.trim())
}

export async function saveGeminiKey(k: string): Promise<{ persisted: boolean }> {
  const v = k.trim()
  if (!looksLikeKey(v)) throw new Error('Chave em formato inválido.')
  await kvSet(KEY, v)
  cache = v
  try {
    // pede ao navegador que NÃO apague os dados do app (iOS/Android) — melhora a permanência
    return { persisted: (await navigator.storage?.persist?.()) ?? false }
  } catch {
    return { persisted: false }
  }
}

export async function deleteGeminiKey(): Promise<void> {
  await kvDelete(KEY)
  cache = null
}

export const maskKey = (k: string): string => `••••••••${k.slice(-4)}`

export async function isStoragePersisted(): Promise<boolean> {
  try {
    return (await navigator.storage?.persisted?.()) ?? false
  } catch {
    return false
  }
}

export function resetGeminiKeyCacheForTests(): void {
  cache = undefined
}
