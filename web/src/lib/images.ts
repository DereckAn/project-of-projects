import { fileSize } from '@/lib/utils'

// Match MAX_IMAGES in crates/server and activity::image_mime in crates/core.
const MAX_IMAGES = 50_000_000
export const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i

/** Match images::BRANCH in crates/core. */
export const IMAGES_BRANCH = 'project-images'

/** Why these can't be sent together, if so. */
export function tooBig(files: File[]): string | null {
  const size = files.reduce((sum, f) => sum + f.size, 0)
  if (size <= MAX_IMAGES) return null
  return `The images are ${fileSize(size)} together. The limit is ${fileSize(MAX_IMAGES)}.`
}

/** Longest side of a photo or screenshot, in pixels. */
const MAX_SIDE = 1920

/** A big PNG or JPG as a smaller WebP, so it loads fast and fits the online limit. Others stay as they are. */
export async function shrink(file: File): Promise<File> {
  if (file.size < 500_000 || !/\.(png|jpe?g)$/i.test(file.name)) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    // Safari can't write WebP and answers with a PNG, so there it keeps its own format.
    for (const type of ['image/webp', file.type]) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.85))
      if (blob?.type !== type || blob.size >= file.size) continue
      const name = type === file.type ? file.name : file.name.replace(/\.\w+$/, '.webp')
      return new File([blob], name, { type })
    }
  } catch {
    // Not one the browser can read: GitHub gets it as it is.
  }
  return file
}
