/**
 * Writes text to the clipboard. `navigator.clipboard` is missing outside a secure context, such
 * as a LuCI page served over plain HTTP, so the text is then handed to a `copy` command.
 */
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text)

  // The text is set on the event because a modal dialog takes focus back from a field outside
  // it. The selected field is for engines that only copy when something is selected.
  const handleCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text)
    event.preventDefault()
  }
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  document.addEventListener('copy', handleCopy)
  try {
    field.select()
    if (!document.execCommand('copy')) {
      throw new Error('Copying to the clipboard was refused')
    }
  } finally {
    document.removeEventListener('copy', handleCopy)
    field.remove()
  }
}
