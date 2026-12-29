import { CheckIcon, DownloadIcon, TrophyIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { products, type Product } from '../../shared/catalog'
import {
  MAX_ATTEMPTS,
  MAX_PROMPT_LENGTH,
  type CheckAnswer,
  type PhotoVersion,
  type StudioProduct,
} from '../../shared/studio'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import {
  StudioError,
  checkPhoto,
  fixPrompt,
  generatePhoto,
  improvePrompt,
  loadStudioProduct,
  publishPhoto,
  revisePhoto,
  translatePrompt,
  uploadOriginal,
  votePhotos,
} from '../studioApi'
import { toSquarePng } from '../toPng'
import { prepareBallot } from '../voteImages'
import { playBranch, type Branch, type TournamentSteps, type Voting } from '../tournament'
import { Answers } from './Answers'
import { StudioNews } from './StudioNews'
import { ToyArt } from './ToyArt'
import { Tournament } from './Tournament'

const PASSWORD_KEY = 'studio-password'

/** Рисунок товара как картинка: он служит исходным фото, пока нет настоящего. */
function drawing(product: Product) {
  const markup = renderToStaticMarkup(<ToyArt shape={product.shape} colors={product.colors} />)
    // Отдельному SVG нужны пространство имён и размеры в пикселях
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace('width="100%" height="100%"', 'width="511" height="511"')
  return new Blob([markup], { type: 'image/svg+xml' })
}

/** Одна попытка в цепочке «Создать с проверкой» */
interface Step {
  version: PhotoVersion
  answers?: CheckAnswer[]
  /** Строка, которую дописали в промпт после этой попытки */
  added?: string
}

const message = (caught: unknown) =>
  caught instanceof Error ? caught.message : 'Что-то пошло не так'

export default function Studio() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(PASSWORD_KEY) ?? '')
  const [productId, setProductId] = useState(products[0].id)
  const [data, setData] = useState<StudioProduct | null>(null)
  const [prompt, setPrompt] = useState('')
  const [translation, setTranslation] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // Ответы проверки по id версии; после перезагрузки страницы проверяем заново
  const [checks, setChecks] = useState<Record<string, CheckAnswer[]>>({})
  const [steps, setSteps] = useState<Step[]>([])
  const [outcome, setOutcome] = useState('')
  const [branches, setBranches] = useState<Branch[]>([])
  const [voting, setVoting] = useState<Voting | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const product = products.find((p) => p.id === productId)!

  const forgetPassword = () => {
    sessionStorage.removeItem(PASSWORD_KEY)
    setPassword('')
  }

  const report = (caught: unknown) => {
    if (caught instanceof StudioError && caught.status === 401) forgetPassword()
    setError(message(caught))
  }

  useEffect(() => {
    if (!password) return
    let stale = false
    loadStudioProduct(password, productId).then(
      (loaded) => !stale && setData(loaded),
      (caught) => !stale && report(caught),
    )
    return () => {
      stale = true
    }
  }, [password, productId])

  const selectProduct = (id: string) => {
    setProductId(id)
    setData(null)
    setTranslation('')
    setError('')
    setNotice('')
    setSteps([])
    setOutcome('')
    setBranches([])
    setVoting(null)
  }

  // Пока идёт действие, товар и кнопки заблокированы: ответ придёт для того же товара
  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (caught) {
      report(caught)
    } finally {
      setBusy('')
    }
  }

  const saveOriginal = async (source: Blob) => {
    const { originalUrl } = await uploadOriginal(password, productId, await toSquarePng(source))
    setData((old) => old && { ...old, originalUrl })
    return originalUrl
  }

  /**
   * Перевод и один рисунок; label — подпись на кнопке перед каждым действием,
   * basePrompt — промпт без дописанных строк, с ним сверяет проверка
   */
  const draw = async (text: string, label: string, basePrompt = text) => {
    setBusy(`${label}переводим промпт…`)
    const { promptEn } = await translatePrompt(password, productId, text)
    setTranslation(promptEn)
    setBusy(`${label}создаём фото…`)
    const version = await generatePhoto(password, productId, text, promptEn, basePrompt)
    setData((old) => old && { ...old, versions: [...old.versions, version] })
    return version
  }

  /** Перед созданием: исходное фото должно быть на сервере; возвращает его адрес */
  const prepare = async () => {
    setTranslation('')
    return data?.originalUrl ?? (await saveOriginal(drawing(product)))
  }

  const create = (event: FormEvent) => {
    event.preventDefault()
    void run('Создаём фото…', async () => {
      await prepare()
      await draw(prompt.trim(), '')
    })
  }

  const createChecked = () =>
    void run('Начинаем…', async () => {
      setSteps([])
      setOutcome('')
      setBranches([])
      setVoting(null)
      await prepare()
      const basePrompt = prompt.trim()
      let text = basePrompt
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const label = `Попытка ${attempt} из ${MAX_ATTEMPTS}: `
        const version = await draw(text, label, basePrompt)
        const update = (change: Partial<Step>) =>
          setSteps((old) =>
            old.map((step) => (step.version.id === version.id ? { ...step, ...change } : step)),
          )
        setSteps((old) => [...old, { version }])

        setBusy(`${label}проверяем…`)
        const { answers } = await checkPhoto(password, productId, version.id)
        update({ answers })
        setChecks((old) => ({ ...old, [version.id]: answers }))

        const problem = answers.find((item) => item.answer === 'нет')
        if (!problem) {
          setOutcome(`Готово с попытки ${attempt}: на все вопросы «да».`)
          return
        }
        if (attempt === MAX_ATTEMPTS) break

        setBusy(`${label}дописываем промпт…`)
        const { line } = await fixPrompt(password, productId, text, problem.question, problem.why)
        update({ added: line })
        // Прежние строки остаются, новая добавляется снизу
        text = `${text}\n${line}`
      }
      setOutcome(`Сделано ${MAX_ATTEMPTS} попытки, но ответы «нет» остались. Выберите лучшую сами.`)
    })

  /** Три модели голосуют за лучший из всех вариантов обеих веток */
  const vote = async (finished: Branch[], originalUrl: string, basePrompt: string) => {
    const variants = finished.flatMap((branch) => branch.variants)
    if (variants.length < 2) return
    setBusy('Три модели голосуют…')
    const ids = variants.map((variant) => variant.version.id)
    setVoting({ ids })
    try {
      const ballot = await prepareBallot(originalUrl, variants.map((variant) => variant.version.url))
      setVoting({ ids, sheet: ballot.sheet })
      const { votes } = await votePhotos(password, productId, { prompt: basePrompt, ...ballot })
      setVoting({ ids, sheet: ballot.sheet, votes })
    } catch (caught) {
      setVoting({ ids, error: message(caught) })
      throw caught
    }
  }

  const startTournament = () =>
    void run('Турнир идёт…', async () => {
      const basePrompt = prompt.trim()
      const sides = [false, true]
      setSteps([])
      setOutcome('')
      setVoting(null)
      const latest: Branch[] = sides.map((improved) => ({
        improved,
        variants: [],
        status: 'Готовимся…',
        error: '',
      }))
      setBranches([...latest])
      const originalUrl = await prepare()

      const actions: TournamentSteps = {
        improve: async (text) => (await improvePrompt(password, productId, text)).prompt,
        draw: async (text, base) => {
          const { promptEn } = await translatePrompt(password, productId, text)
          const version = await generatePhoto(password, productId, text, promptEn, base)
          setData((old) => old && { ...old, versions: [...old.versions, version] })
          return version
        },
        check: async (version) => {
          const { answers } = await checkPhoto(password, productId, version)
          setChecks((old) => ({ ...old, [version]: answers }))
          return answers
        },
        revise: (version, problems) => revisePhoto(password, productId, version, problems),
      }
      // Ветки идут одновременно; если одна остановилась, другая всё равно доходит до конца
      const results = await Promise.allSettled(
        sides.map((improved, i) =>
          playBranch(actions, basePrompt, improved, (branch) => {
            latest[i] = branch
            setBranches([...latest])
          }),
        ),
      )
      // Голосуем за то, что получилось, даже если одна ветка остановилась
      await vote(latest, originalUrl, basePrompt)
      const failed = results.find((result) => result.status === 'rejected')
      if (failed) throw failed.reason
    })

  const check = (version: string) =>
    void run('Проверяем фото…', async () => {
      const { answers } = await checkPhoto(password, productId, version)
      setChecks((old) => ({ ...old, [version]: answers }))
    })

  const publish = (version: string | null) =>
    void run('Меняем фото на сайте…', async () => {
      const { current } = await publishPhoto(password, productId, version)
      setData((old) => old && { ...old, current })
      setNotice('Готово. На сайте фото обновится в течение минуты.')
    })

  if (!password) {
    return (
      <Page>
        <form
          className="grid max-w-sm gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            const value = String(new FormData(event.currentTarget).get('password') ?? '')
            if (!value) return
            sessionStorage.setItem(PASSWORD_KEY, value)
            setError('')
            setPassword(value)
          }}
        >
          <Label htmlFor="password">Пароль владельца</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" />
          <Button type="submit">Войти</Button>
        </form>
        {error && <Failure text={error} />}
      </Page>
    )
  }

  const originalSrc = data?.originalUrl

  return (
    <Page>
      <StudioNews password={password} />
      <form onSubmit={create} className="grid max-w-xl gap-3">
        <Label htmlFor="product">Товар</Label>
        <NativeSelect
          id="product"
          value={productId}
          disabled={!!busy}
          onChange={(event) => selectProduct(event.target.value)}
          className="w-full"
        >
          {products.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Label htmlFor="prompt">Что сделать с фото</Label>
        <Textarea
          id="prompt"
          value={prompt}
          maxLength={MAX_PROMPT_LENGTH}
          placeholder="Например: сделай фото игрушки на ёлочной ветке, мягкий тёплый свет"
          onChange={(event) => setPrompt(event.target.value)}
        />
        <Button type="submit" disabled={!!busy || !data || !prompt.trim()}>
          {busy && <Spinner />}
          {busy || 'Создать'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!!busy || !data || !prompt.trim()}
          onClick={createChecked}
        >
          <CheckIcon />
          Создать с проверкой
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!!busy || !data || !prompt.trim()}
          onClick={startTournament}
        >
          <TrophyIcon />
          Турнир
        </Button>
        {translation && (
          <p className="text-sm text-muted-foreground">
            Перевод для модели: <span lang="en">{translation}</span>
          </p>
        )}
      </form>

      {error && <Failure text={error} />}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}

      {steps.length > 0 && (
        <section aria-labelledby="steps" className="grid gap-3">
          <h2 id="steps" className="text-lg font-semibold">
            Шаги проверки
          </h2>
          <ol className="grid gap-3">
            {steps.map((step, i) => (
              <li key={step.version.id} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[14rem_1fr]">
                <img
                  src={step.version.url}
                  alt={`Попытка ${i + 1}`}
                  className="aspect-square w-full rounded-md object-contain"
                />
                <div className="grid content-start gap-2 text-sm break-words">
                  <h3 className="font-medium">Попытка {i + 1}</h3>
                  <p className="whitespace-pre-line">{step.version.prompt}</p>
                  {step.answers ? (
                    <Answers answers={step.answers} />
                  ) : (
                    <p className="text-muted-foreground">
                      {busy ? 'Проверяем…' : 'Не проверено'}
                    </p>
                  )}
                  {step.added && (
                    <p>
                      <strong>Дописано в промпт:</strong> {step.added}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {outcome && (
            <p role="status" className="text-sm font-medium">
              {outcome}
            </p>
          )}
        </section>
      )}

      {branches.length > 0 && (
        <Tournament
          branches={branches}
          voting={voting}
          versionNumber={(id) => (data?.versions.findIndex((v) => v.id === id) ?? -1) + 1}
          running={!!busy && branches.some((branch) => branch.status)}
        />
      )}

      {!data ? (
        !error && <Spinner className="size-8" aria-label="Загрузка" />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Photo
            title="Исходное фото"
            caption={originalSrc ? 'Эту картинку получает модель' : 'Пока это рисунок из каталога'}
            src={originalSrc}
            fallback={<ToyArt shape={product.shape} colors={product.colors} />}
            download={`${productId}-original.png`}
            onSite={data.current === 'original'}
            busy={!!busy}
            onPublish={originalSrc ? () => publish('original') : undefined}
          >
            <Button variant="outline" disabled={!!busy} onClick={() => fileInput.current?.click()}>
              <UploadIcon />
              Загрузить своё фото
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void run('Загружаем фото…', async () => {
                  await saveOriginal(file)
                })
              }}
            />
          </Photo>
          {data.versions.map((version, index) => (
            <Photo
              key={version.id}
              title={`Версия ${index + 1}`}
              caption={version.prompt}
              translation={version.promptEn}
              src={version.url}
              download={`${productId}-v${index + 1}`}
              onSite={data.current === version.id}
              busy={!!busy}
              onPublish={() => publish(version.id)}
              answers={checks[version.id]}
              onCheck={() => check(version.id)}
            />
          ))}
        </ul>
      )}
      {data?.current && (
        <Button variant="ghost" className="justify-self-start" disabled={!!busy} onClick={() => publish(null)}>
          Вернуть на сайт рисунок
        </Button>
      )}
    </Page>
  )
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto grid max-w-300 gap-6 px-3 py-6 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Фотостудия</h1>
        <a href="/" className="text-sm underline underline-offset-4">
          В магазин
        </a>
      </div>
      {children}
    </main>
  )
}

function Failure({ text }: { text: string }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  )
}

interface PhotoProps {
  title: string
  caption: string
  translation?: string
  src?: string | null
  fallback?: ReactNode
  /** Имя файла; расширение берётся по типу картинки */
  download: string
  onSite: boolean
  busy: boolean
  onPublish?: () => void
  onCheck?: () => void
  answers?: CheckAnswer[]
  children?: ReactNode
}

function Photo(props: PhotoProps) {
  const [extension, setExtension] = useState('png')
  const name = props.download.endsWith('.png') ? props.download : `${props.download}.${extension}`

  return (
    <li>
      <Card className="h-full py-0">
        <CardContent className="flex h-full flex-col gap-3 p-3">
          <div className="aspect-square w-full overflow-hidden rounded-md bg-muted/50">
            {props.src ? (
              <img
                src={props.src}
                alt={props.title}
                className="size-full object-contain"
                // Модель может вернуть JPEG: узнаём тип, чтобы назвать файл правильно
                onLoad={() =>
                  void fetch(props.src!).then((response) =>
                    setExtension(response.headers.get('content-type')?.includes('jpeg') ? 'jpg' : 'png'),
                  )
                }
              />
            ) : (
              props.fallback
            )}
          </div>
          {props.answers && <Answers answers={props.answers} />}
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{props.title}</h2>
            {props.onSite && <Badge>На сайте</Badge>}
          </div>
          <div className="flex-1 text-sm break-words">
            <p className="whitespace-pre-line">{props.caption}</p>
            {props.translation && (
              <p lang="en" className="text-muted-foreground">
                {props.translation}
              </p>
            )}
          </div>
          {props.children}
          {props.onCheck && (
            <Button variant="outline" disabled={props.busy} onClick={props.onCheck}>
              <CheckIcon />
              Проверить
            </Button>
          )}
          {props.src && (
            <a href={props.src} download={name} className={buttonVariants({ variant: 'outline' })}>
              <DownloadIcon />
              Скачать
            </a>
          )}
          {props.onPublish && (
            <Button disabled={props.busy || props.onSite} onClick={props.onPublish}>
              Заменить на сайте
            </Button>
          )}
        </CardContent>
      </Card>
    </li>
  )
}
