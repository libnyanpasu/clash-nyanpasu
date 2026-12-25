import { createShellWindowAdapter } from '@nyanpasu/platform'
import { createFileRoute, redirect } from '@tanstack/react-router'

/** Where the mobile shell starts an editor window, which knows its document. */
export const Route = createFileRoute('/(editor)/editor/')({
  beforeLoad: () => {
    throw redirect({
      href: createShellWindowAdapter()?.path() ?? '/main',
      replace: true,
    })
  },
})
