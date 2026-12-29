import type { LoadedNews, NewsRun } from '../shared/news'
import type { CheckAnswer, PhotoVersion, StudioProduct, Vote } from '../shared/studio'

export class StudioError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function call<T>(password: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/studio/${path}`, {
    ...init,
    headers: { ...init.headers, 'x-studio-password': encodeURIComponent(password) },
  }).catch(() => {
    throw new StudioError('Нет связи с сервером. Попробуйте ещё раз.', 0)
  })
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (!response.ok || !body) {
    throw new StudioError(body?.error ?? 'Сервер не ответил', response.status)
  }
  return body
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const loadStudioProduct = (password: string, id: string) =>
  call<StudioProduct>(password, `products/${id}`)

export const uploadOriginal = (password: string, id: string, png: Blob) =>
  call<{ originalUrl: string }>(password, `original/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/png' },
    body: png,
  })

export const translatePrompt = (password: string, id: string, prompt: string) =>
  call<{ promptEn: string }>(password, `translate/${id}`, json({ prompt }))

export const generatePhoto = (
  password: string,
  id: string,
  prompt: string,
  promptEn: string,
  basePrompt: string,
) => call<PhotoVersion>(password, `generate/${id}`, json({ prompt, promptEn, basePrompt }))

export const checkPhoto = (password: string, id: string, version: string) =>
  call<{ answers: CheckAnswer[] }>(password, `check/${id}`, json({ version }))

export const fixPrompt = (
  password: string,
  id: string,
  prompt: string,
  question: string,
  why: string,
) => call<{ line: string }>(password, `fix/${id}`, json({ prompt, question, why }))

export const improvePrompt = (password: string, id: string, prompt: string) =>
  call<{ prompt: string }>(password, `improve/${id}`, json({ prompt }))

export const revisePhoto = (
  password: string,
  id: string,
  version: string,
  problems: CheckAnswer[],
) => call<{ problem: string; line: string }>(password, `revise/${id}`, json({ version, problems }))

/** Картинки для голосования: уже уменьшенные, строками data: */
export interface Ballot {
  prompt: string
  original: string
  sheet: string
  candidates: string[]
}

export const votePhotos = (password: string, id: string, ballot: Ballot) =>
  call<{ votes: Vote[] }>(password, `vote/${id}`, json(ballot))

export const publishPhoto = (password: string, id: string, version: string | null) =>
  call<{ current: string | null }>(password, `publish/${id}`, json({ version }))

export const loadedNews = (password: string) => call<{ items: LoadedNews[] }>(password, 'news')

export const refreshNews = (password: string) =>
  call<NewsRun>(password, 'news', { method: 'POST' })
