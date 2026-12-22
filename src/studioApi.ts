import type { PhotoVersion, StudioProduct } from '../shared/studio'

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, init).catch(() => {
    throw new Error('Нет связи с сервером. Попробуйте ещё раз.')
  })
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok || !body) throw new Error(body?.error ?? 'Сервер не ответил')
  return body
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const loadStudioProduct = (id: string) =>
  call<StudioProduct>(`products/${id}`)

export const uploadOriginal = (id: string, png: Blob) =>
  call<{ originalUrl: string }>(`original/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/png' },
    body: png,
  })

export const translatePrompt = (prompt: string) =>
  call<{ promptEn: string }>('translate', json({ prompt }))

export const generatePhoto = (id: string, prompt: string, promptEn: string) =>
  call<PhotoVersion>(`generate/${id}`, json({ prompt, promptEn }))

export const publishPhoto = (id: string, version: string | null) =>
  call<{ current: string | null }>(`publish/${id}`, json({ version }))
