/** Maior lado da foto guardada. Basta para avatar e telão, e fica com uns 30–80 KB. */
export const PHOTO_MAX_SIDE = 512

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('não consegui abrir essa imagem'))
    }
    img.src = url
  })
}

/**
 * Reduz a foto no próprio celular e devolve um data URL JPEG.
 * O navegador já aplica a rotação do EXIF ao desenhar a imagem (foto "deitada" do iPhone).
 */
export async function resizeImage(file: Blob, maxSide = PHOTO_MAX_SIDE): Promise<string> {
  const img = await loadImage(file)
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const width = Math.max(1, Math.round(img.naturalWidth * scale))
  const height = Math.max(1, Math.round(img.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('este navegador não consegue preparar a foto')
  ctx.drawImage(img, 0, 0, width, height)
  return canvas.toDataURL('image/jpeg', 0.85)
}
