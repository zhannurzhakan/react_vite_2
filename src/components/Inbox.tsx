import { CheckIcon, CopyIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  MAX_MESSAGES,
  MAX_MESSAGE_LENGTH,
  type InboxResult,
} from '../../shared/inbox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'

/** Сколько сообщений разбирается одновременно */
const AT_ONCE = 3

interface Item {
  message: string
  /** Уже отправлено на разбор, а не ждёт очереди */
  started?: boolean
  result?: InboxResult
  error?: string
}

async function sortMessage(message: string): Promise<InboxResult> {
  const response = await fetch('/api/inbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  }).catch(() => {
    throw new Error('Нет связи с сервером. Попробуйте ещё раз.')
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) {
    throw new Error((body as { error?: string } | null)?.error ?? 'Не получилось разобрать')
  }
  return body as InboxResult
}

/** Только копирование: страница ничего никому не отправляет */
function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <Button
      variant="outline"
      size="sm"
      className="justify-self-start"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState('copied'),
          () => setState('failed'),
        )
      }
    >
      {state === 'copied' ? <CheckIcon /> : <CopyIcon />}
      {state === 'copied'
        ? 'Скопировано'
        : state === 'failed'
          ? 'Не вышло, выделите текст'
          : 'Скопировать ответ'}
    </Button>
  )
}

function Path({ result }: { result: InboxResult }) {
  return (
    <div className="grid gap-1 border-t pt-3">
      <p className="font-medium">Путь</p>
      <ol className="grid list-decimal gap-2 pl-5 text-muted-foreground">
        <li>
          Тема: {result.topic}. Срочность: {result.urgency}.
        </li>
        {result.attempts.map((attempt, index) => (
          <li key={index}>
            <p>
              Ответ, попытка {index + 1}: «{attempt.answer}»
            </p>
            <p>
              Проверка:{' '}
              {attempt.problems.length === 0
                ? 'лишнего нет.'
                : `лишнее — ${attempt.problems.join('; ')}.`}
            </p>
            {attempt.addedLine && <p>Добавили в промпт: «{attempt.addedLine}»</p>}
          </li>
        ))}
        {!result.answer && <li>Нужен человек: {result.reason}</li>}
      </ol>
    </div>
  )
}

function MessageCard({ item }: { item: Item }) {
  const { message, started, result, error } = item
  return (
    <Card size="sm">
      <CardContent className="break-words">
        <p className="font-medium whitespace-pre-wrap">{message}</p>

        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : !result && !started ? (
          <p className="text-muted-foreground">В очереди</p>
        ) : !result ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner aria-hidden /> Разбираю…
          </p>
        ) : (
          <>
            {result.answer ? (
              <div className="grid gap-2">
                <Badge className="justify-self-start">Готов ответ</Badge>
                <p className="text-base whitespace-pre-wrap">{result.answer}</p>
                <CopyButton text={result.answer} />
              </div>
            ) : (
              <Badge variant="destructive">Нужен человек</Badge>
            )}
            <Path result={result} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** Страница владельца «Разбор входящих»: по сообщению на строку, ответы копируются вручную. */
export default function Inbox() {
  const [text, setText] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [running, setRunning] = useState(false)
  // Номер запуска: новые карточки не должны наследовать «Скопировано» от прошлых
  const [run, setRun] = useState(0)

  useEffect(() => {
    document.title = 'Разбор входящих — Ёлкино'
  }, [])

  const messages = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const problem =
    messages.length > MAX_MESSAGES
      ? `За раз не больше ${MAX_MESSAGES} сообщений.`
      : messages.some((message) => message.length > MAX_MESSAGE_LENGTH)
        ? `Одно сообщение не длиннее ${MAX_MESSAGE_LENGTH} символов.`
        : null

  const sortAll = async () => {
    setRunning(true)
    setRun((n) => n + 1)
    setItems(messages.map((message) => ({ message })))
    const finish = (index: number, patch: Partial<Item>) =>
      setItems((current) =>
        current.map((item, i) => (i === index ? { ...item, ...patch } : item)),
      )
    let next = 0
    const worker = async () => {
      while (next < messages.length) {
        const index = next++
        finish(index, { started: true })
        try {
          finish(index, { result: await sortMessage(messages[index]) })
        } catch (caught) {
          finish(index, { error: (caught as Error).message })
        }
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
    setRunning(false)
  }

  return (
    <main className="mx-auto grid max-w-180 gap-4 px-3 py-6 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Разбор входящих</h1>
        <a href="/" className="text-sm underline underline-offset-4">
          В магазин
        </a>
      </div>

      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void sortAll()
        }}
      >
        <Textarea
          aria-label="Сообщения клиентов, каждое с новой строки"
          placeholder="Вставьте сообщения клиентов, каждое с новой строки"
          className="min-h-32"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <Button
          type="submit"
          className="justify-self-start"
          disabled={running || messages.length === 0 || problem !== null}
        >
          {running && <Spinner aria-hidden />}
          Разобрать
        </Button>
        <p className="text-sm text-muted-foreground">
          Никому ничего не отправляется: ответ вы копируете сами.
        </p>
      </form>

      <ul className="grid gap-3" aria-live="polite">
        {items.map((item, index) => (
          <li key={`${run}-${index}`}>
            <MessageCard item={item} />
          </li>
        ))}
      </ul>
    </main>
  )
}
