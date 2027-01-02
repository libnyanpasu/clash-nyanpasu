export const imagePixels = async (src: string) => {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to load icon pixels'))
    image.src = src
  })
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0)

  return context.getImageData(0, 0, canvas.width, canvas.height)
}

export const isSamePixels = (a: ImageData, b: ImageData) =>
  a.width === b.width &&
  a.height === b.height &&
  a.data.every((value, index) => value === b.data[index])
