import { CheckIcon, DownloadIcon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { products, type Product } from '../../shared/catalog'
import { MAX_PROMPT_LENGTH, type CheckAnswer, type StudioProduct } from '../../shared/studio'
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
  generatePhoto,
  loadStudioProduct,
  publishPhoto,
  translatePrompt,
  uploadOriginal,
} from '../studioApi'
import { toSquarePng } from '../toPng'
import { ToyArt } from './ToyArt'

const PASSWORD_KEY = 'studio-password'

/** Рисунок товара как картинка: он служит исходным фото, пока нет настоящего. */
function drawing(product: Product) {
  const markup = renderToStaticMarkup(<ToyArt shape={product.shape} colors={product.colors} />)
    // Отдельному SVG нужны пространство имён и размеры в пикселях
    .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    .replace('width="100%" height="100%"', 'width="511" height="511"')
  return new Blob([markup], { type: 'image/svg+xml' })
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
  }

  const create = (event: FormEvent) => {
    event.preventDefault()
    void run('Переводим промпт…', async () => {
      setTranslation('')
      const { promptEn } = await translatePrompt(password, prompt)
      setTranslation(promptEn)
      setBusy('Создаём фото…')
      if (!data?.originalUrl) await saveOriginal(drawing(product))
      const version = await generatePhoto(password, productId, prompt.trim(), promptEn)
      setData((old) => old && { ...old, versions: [...old.versions, version] })
    })
  }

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
                if (file) void run('Загружаем фото…', () => saveOriginal(file))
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
          {props.answers && (
            <ul aria-label="Результат проверки" aria-live="polite" className="grid gap-1 text-sm">
              {props.answers.map((item, i) => (
                <li key={i}>
                  {item.question}{' '}
                  <strong className={item.answer === 'нет' ? 'text-destructive' : undefined}>
                    {item.answer}
                  </strong>
                  . <span className="text-muted-foreground">{item.why}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{props.title}</h2>
            {props.onSite && <Badge>На сайте</Badge>}
          </div>
          <div className="flex-1 text-sm break-words">
            <p>{props.caption}</p>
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
