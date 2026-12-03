import { useState } from 'react'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'

const TEST_PREFIX = 'error reporting test'

/** Throws while rendering, so the route's error boundary catches it. */
const RenderCrash = (): never => {
  throw new Error(`${TEST_PREFIX}: render error`)
}

export default function ErrorReportingDebug() {
  const [crash, setCrash] = useState(false)

  const handleConsoleWarn = () => {
    console.warn(`${TEST_PREFIX}: console warning`)
  }

  const handleConsoleError = () => {
    console.error(
      new Error(`${TEST_PREFIX}: console error`, {
        cause: new Error(`${TEST_PREFIX}: root cause`),
      }),
    )
  }

  const handleUncaughtError = () => {
    setTimeout(() => {
      throw new Error(`${TEST_PREFIX}: uncaught error`)
    })
  }

  const handleUnhandledRejection = () => {
    Promise.reject(new Error(`${TEST_PREFIX}: unhandled rejection`))
  }

  return (
    <ItemSection data-slot="error-reporting-debug-section">
      <ItemSectionHeader>
        <ItemSectionTitle>Error Reporting Test</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        Each row emits one event, written to the application log under the
        clash_nyanpasu::frontend target within about a second. Repeats within a
        minute are merged into one counted record. The render error replaces
        this page with the error screen.
      </ItemSectionDescription>

      <ItemGroup>
        <ItemAction title="console.warn" onClick={handleConsoleWarn} />

        <ItemAction title="console.error" onClick={handleConsoleError} />

        <ItemAction title="Uncaught Error" onClick={handleUncaughtError} />

        <ItemAction
          title="Unhandled Rejection"
          onClick={handleUnhandledRejection}
        />

        <ItemAction title="Render Error" onClick={() => setCrash(true)} />
      </ItemGroup>

      {crash && <RenderCrash />}
    </ItemSection>
  )
}
