import { bindings, defineConfig, triggers } from 'cf/config'
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'react-vite',
    compatibilityDate: '2026-12-08',
    entrypoint,
    assets: {
      notFoundHandling: 'single-page-application',
    },
    observability: {
      enabled: true,
    },
    // «Новости»: свежие записи из лент раз в день, в 03:00 UTC (08:00 в Астане)
    triggers: [triggers.scheduled({ schedule: '0 3 * * *' })],
    env: {
      // Workers AI для консультанта; локально ходит в настоящий Cloudflare
      AI: bindings.ai({ dev: { remote: true } }),
      // Фотостудия: картинки товаров и пароль владельца
      // id уже созданного хранилища react-vite-2-photos (это не секрет)
      PHOTOS: bindings.kv({ id: '07458993aa2540d198ceaf2f54dcefa4' }),
      STUDIO_PASSWORD: bindings.secret(),
    },
  },
})
