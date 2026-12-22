import type { Product } from '../../shared/catalog'
import { ToyArt } from './ToyArt'

/** Фото товара, а пока его нет — рисунок. */
export function ProductArt({ product }: { product: Product }) {
  if (!product.image) return <ToyArt shape={product.shape} colors={product.colors} />
  return (
    <img
      src={product.image}
      alt=""
      loading="lazy"
      className="size-full rounded-md object-contain"
    />
  )
}
