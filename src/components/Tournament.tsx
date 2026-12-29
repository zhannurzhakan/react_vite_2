import { Answers } from './Answers'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { bestVariants, tally, yesCount, type Branch, type Voting } from '../tournament'

interface Props {
  branches: Branch[]
  voting: Voting | null
  /** Номер картинки в списке версий ниже */
  versionNumber: (id: string) => number
  running: boolean
}

const branchName = (improved: boolean) => (improved ? 'Б' : 'А')

const plural = (count: number) => (count === 1 ? 'голос' : count < 5 ? 'голоса' : 'голосов')

export function Tournament({ branches, voting, versionNumber, running }: Props) {
  // Отмечаем лучшую, только когда обе ветки закончили: иначе отметка прыгает
  const best = running ? null : bestVariants(branches)
  const numbers = best?.ids.map(versionNumber).sort((a, b) => a - b) ?? []

  // Номера в голосовании идут подряд: ветка А, затем ветка Б
  const ballot = branches.flatMap((branch) =>
    branch.variants.map((variant, i) => ({ variant, improved: branch.improved, index: i + 1 })),
  )
  const result = voting?.votes
    ? tally(voting.votes, ballot.map((item) => item.variant))
    : null
  const place = (number: number) => {
    const item = ballot[number - 1]
    return item
      ? `ветка ${branchName(item.improved)}, вариант ${item.index}, версия ${versionNumber(item.variant.version.id)}`
      : ''
  }
  const winnerId =
    result?.winners.length === 1 ? ballot[result.winners[0] - 1]?.variant.version.id : undefined

  return (
    <section aria-labelledby="tournament" className="grid gap-3">
      <h2 id="tournament" className="text-lg font-semibold">
        Турнир
      </h2>
      {numbers.length > 0 && (
        <p role="status" className="text-sm font-medium">
          {numbers.length === 1
            ? `Лучшая по числу «да» (${best!.top}): версия ${numbers[0]}.`
            : `Поровну по числу «да» (${best!.top}): версии ${numbers.join(', ')}. Выберите из них сами.`}
        </p>
      )}
      {voting && (
        <div className="grid gap-2 rounded-md border p-3 text-sm break-words">
          <h3 className="font-medium">Голосование трёх моделей</h3>
          {!voting.votes && !voting.error && (
            <p role="status" className="flex items-center gap-2 text-muted-foreground">
              <Spinner />
              Модели смотрят все варианты…
            </p>
          )}
          {voting.error && (
            <p role="alert" className="text-destructive">
              Голосование не получилось: {voting.error}
            </p>
          )}
          {voting.votes && result && (
            <>
              <p role="status" className="text-base font-semibold">
                {result.winners.length === 0
                  ? 'Никто не проголосовал.'
                  : result.winners.length === 1
                    ? `Победитель: № ${result.winners[0]} — ${place(result.winners[0])}.`
                    : `Ничья: ${result.winners.map((n) => `№ ${n} (${place(n)})`).join('; ')}. Выберите сами.`}
              </p>
              {result.score.length > 0 && (
                <p>
                  Счёт:{' '}
                  {result.score
                    .map(([number, count]) => `№ ${number} — ${count} ${plural(count)}`)
                    .join(' · ')}
                  {result.byCheck && '. Голоса поровну: решило число «да».'}
                </p>
              )}
              <ul className="grid gap-1">
                {voting.votes.map((vote) => (
                  <li key={vote.model}>
                    <strong>{vote.model.split('/').pop()}</strong>:{' '}
                    {vote.winner ? (
                      <>
                        № {vote.winner} ({place(vote.winner)}). {vote.reason}
                      </>
                    ) : (
                      <span className="text-muted-foreground">не голосовала. {vote.reason}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {voting.sheet && (
            <details>
              <summary className="cursor-pointer">Лист с номерами</summary>
              <img src={voting.sheet} alt="Все варианты с номерами" className="w-full max-w-xl pt-2" />
            </details>
          )}
        </div>
      )}
      <div className="grid items-start gap-4 md:grid-cols-2">
        {branches.map((branch) => (
          <div key={String(branch.improved)} className="grid gap-3">
            <h3 className="font-medium">
              {branch.improved ? 'Ветка Б: промпт поправил ИИ' : 'Ветка А: ваш промпт'}
            </h3>
            <ol className="grid gap-3">
              {branch.variants.map((variant, i) => {
                const isBest = best?.ids.includes(variant.version.id)
                const isWinner = winnerId === variant.version.id
                const number = ballot.findIndex((item) => item.variant === variant) + 1
                return (
                  <li
                    key={variant.version.id}
                    className={`grid gap-2 rounded-md border p-3 text-sm break-words ${(winnerId ? isWinner : isBest) ? 'border-primary ring-2 ring-primary' : ''}`}
                  >
                    <img
                      src={variant.version.url}
                      alt={`Ветка ${branch.improved ? 'Б' : 'А'}, вариант ${i + 1}`}
                      className="aspect-square w-full rounded-md object-contain"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="font-medium">
                        {voting && `№ ${number} · `}Вариант {i + 1} · версия{' '}
                        {versionNumber(variant.version.id)}
                      </h4>
                      <span className="flex gap-1">
                        {isWinner && <Badge>Победитель</Badge>}
                        {isBest && <Badge variant="secondary">Лучшая по «да»</Badge>}
                      </span>
                    </div>
                    <p className="whitespace-pre-line">{variant.version.prompt}</p>
                    {variant.answers ? (
                      <details>
                        <summary className="cursor-pointer font-medium">
                          «да»: {yesCount(variant.answers)} из {variant.answers.length}
                        </summary>
                        <div className="pt-2">
                          <Answers answers={variant.answers} />
                        </div>
                      </details>
                    ) : (
                      <p className="text-muted-foreground">
                        {branch.status ? 'Проверяем…' : 'Не проверено'}
                      </p>
                    )}
                    {variant.added && (
                      <>
                        <p>
                          <strong>Что не так:</strong> {variant.problem}
                        </p>
                        <p>
                          <strong>Дописано в следующий:</strong> {variant.added}
                        </p>
                      </>
                    )}
                  </li>
                )
              })}
            </ol>
            {branch.status && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                {branch.status}
              </p>
            )}
            {branch.error && (
              <p role="alert" className="text-sm text-destructive">
                Ветка остановилась: {branch.error}
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
