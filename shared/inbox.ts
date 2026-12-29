// Общее для страницы /inbox и Worker: ограничения и формат разбора одного сообщения.

export const MAX_MESSAGE_LENGTH = 1000
export const MAX_MESSAGES = 20
export const MAX_ATTEMPTS = 3

export const URGENCIES = ['высокая', 'средняя', 'низкая'] as const
export type Urgency = (typeof URGENCIES)[number]

/** Одна попытка: черновик ответа и что в нём нашла проверка */
export interface InboxAttempt {
  answer: string
  /** Чего нет в правилах. Пустой список — проверка пройдена */
  problems: string[]
  /** Строка, которую добавили в промпт перед следующей попыткой */
  addedLine?: string
}

/** Весь путь одного сообщения */
export interface InboxResult {
  topic: string
  urgency: Urgency
  /** Готовый ответ, который прошёл проверку. Без него нужен человек */
  answer?: string
  /** Почему нужен человек */
  reason?: string
  attempts: InboxAttempt[]
}
