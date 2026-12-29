// «Фотостудия»: общие для сайта и Worker лимиты и форматы.

export const MAX_PROMPT_LENGTH = 500
/** «Создать с проверкой»: сколько раз рисовать и какой длины может быть дописанная строка */
export const MAX_ATTEMPTS = 3
export const MAX_FIX_LENGTH = 200
/** «Турнир»: картинок в ветке — первая и две исправленные, не длиннее цепочки выше */
export const BRANCH_VARIANTS = MAX_ATTEMPTS
/** Промпт вместе с дописанными строками */
export const MAX_FULL_PROMPT_LENGTH =
  MAX_PROMPT_LENGTH + (MAX_ATTEMPTS - 1) * (MAX_FIX_LENGTH + 1)
/** FLUX.2 принимает входные картинки только меньше 512×512 */
export const MAX_SOURCE_SIDE = 511
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024
export const OUTPUT_SIDE = 1024

export interface PhotoVersion {
  id: string
  /** Промпт, как его написал владелец */
  prompt: string
  /**
   * «Создать с проверкой»: первоначальный промпт без дописанных строк.
   * С ним сверяет картинку проверка; у обычной версии его нет.
   */
  basePrompt?: string
  /** Перевод, который получила модель */
  promptEn: string
  createdAt: string
  url: string
}

/** Ответ модели на один вопрос проверки */
export interface CheckAnswer {
  question: string
  answer: 'да' | 'нет'
  why: string
}

/** Кто голосует в «Турнире». sheet — модель берёт одну картинку, ей даём общий лист */
export const VOTERS = [
  { model: '@cf/google/gemma-4-26b-a4b-it', sheet: false },
  { model: '@cf/meta/llama-4-scout-17b-16e-instruct', sheet: false },
  { model: '@cf/meta/llama-3.2-11b-vision-instruct', sheet: true },
]
/** Уменьшенная картинка или лист для голосования строкой data: — не длиннее */
export const MAX_BALLOT_IMAGE = 1_500_000

export interface Vote {
  model: string
  /** Номер картинки, начиная с 1; null, если модель не проголосовала */
  winner: number | null
  /** Почему она: одна фраза, а без голоса — что случилось */
  reason: string
}

export interface StudioProduct {
  /** Исходное фото; null, пока его нет и показывается рисунок */
  originalUrl: string | null
  versions: PhotoVersion[]
  /** id версии на сайте, 'original' или null (на сайте рисунок) */
  current: string | null
}
