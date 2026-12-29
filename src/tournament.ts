// «Турнир»: две ветки с одним пожеланием. А — промпт владельца как есть,
// Б — промпт, который ИИ поправил до генерации. В каждой ветке ИИ дважды
// смотрит на картинку, называет, что не так, и дописывает строку.

import {
  BRANCH_VARIANTS,
  type CheckAnswer,
  type PhotoVersion,
  type Vote,
} from '../shared/studio'

export interface Variant {
  version: PhotoVersion
  answers?: CheckAnswer[]
  /** Что ИИ увидел не так и какую строку дописал для следующего варианта */
  problem?: string
  added?: string
}

export interface Branch {
  /** true у ветки Б */
  improved: boolean
  variants: Variant[]
  /** Что ветка делает сейчас; пусто, когда она закончила */
  status: string
  /** Почему ветка остановилась раньше времени */
  error: string
}

export interface TournamentSteps {
  improve: (prompt: string) => Promise<string>
  draw: (text: string, basePrompt: string) => Promise<PhotoVersion>
  check: (version: string) => Promise<CheckAnswer[]>
  revise: (version: string, problems: CheckAnswer[]) => Promise<{ problem: string; line: string }>
}

/** Модель иногда не отвечает с первого раза: даём вторую попытку. */
const twice = <T>(action: () => Promise<T>) => action().catch(() => action())

export async function playBranch(
  steps: TournamentSteps,
  basePrompt: string,
  improved: boolean,
  onChange: (branch: Branch) => void,
) {
  let branch: Branch = { improved, variants: [], status: '', error: '' }
  const update = (change: Partial<Branch>) => {
    branch = { ...branch, ...change }
    onChange(branch)
  }
  const updateLast = (change: Partial<Variant>) => {
    const last = branch.variants.length - 1
    update({ variants: branch.variants.map((v, i) => (i === last ? { ...v, ...change } : v)) })
  }

  try {
    let text = basePrompt
    if (improved) {
      update({ status: 'ИИ правит промпт до генерации…' })
      text = await twice(() => steps.improve(basePrompt))
    }
    for (let number = 1; number <= BRANCH_VARIANTS; number++) {
      const label = `Вариант ${number} из ${BRANCH_VARIANTS}: `
      update({ status: `${label}создаём фото…` })
      const version = await twice(() => steps.draw(text, basePrompt))
      update({ variants: [...branch.variants, { version }], status: `${label}проверяем…` })

      // Без ответов проверки ветка идёт дальше: ИИ всё равно смотрит на саму картинку
      const answers = await twice(() => steps.check(version.id)).catch(() => undefined)
      updateLast({ answers })
      if (number === BRANCH_VARIANTS) break

      update({ status: `${label}ИИ смотрит, что не так…` })
      const problems = answers?.filter((item) => item.answer === 'нет') ?? []
      const { problem, line } = await twice(() => steps.revise(version.id, problems))
      updateLast({ problem, added: line })
      // Прежние строки остаются, новая добавляется снизу
      text = `${text}\n${line}`
    }
  } catch (caught) {
    update({ error: caught instanceof Error ? caught.message : 'Что-то пошло не так' })
    throw caught
  } finally {
    update({ status: '' })
  }
}

export const yesCount = (answers: CheckAnswer[]) =>
  answers.filter((item) => item.answer === 'да').length

/** Картинки с наибольшим числом «да»; при равенстве их несколько. */
export function bestVariants(branches: Branch[]) {
  const checked = branches
    .flatMap((branch) => branch.variants)
    .flatMap((v) => (v.answers ? [{ id: v.version.id, yes: yesCount(v.answers) }] : []))
  const top = Math.max(0, ...checked.map((item) => item.yes))
  return { top, ids: checked.filter((item) => item.yes === top).map((item) => item.id) }
}

/** Голосование трёх моделей после обеих веток. */
export interface Voting {
  /** Версии в порядке номеров: сначала ветка А, потом Б */
  ids: string[]
  /** Лист с номерами, который получает модель с одной картинкой */
  sheet?: string
  votes?: Vote[]
  error?: string
}

/** Счёт голосов по номерам. При равенстве решает число «да» в проверке. */
export function tally(votes: Vote[], variants: Variant[]) {
  const counts = new Map<number, number>()
  for (const { winner } of votes) {
    if (winner) counts.set(winner, (counts.get(winner) ?? 0) + 1)
  }
  const score = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  const top = score[0]?.[1] ?? 0
  const leaders = score.filter(([, count]) => count === top).map(([number]) => number)
  const yes = (number: number) => yesCount(variants[number - 1]?.answers ?? [])
  const best = Math.max(0, ...leaders.map(yes))
  const winners = leaders.filter((number) => yes(number) === best)
  return { score, winners, byCheck: winners.length < leaders.length }
}
