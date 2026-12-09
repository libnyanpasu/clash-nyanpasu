import type * as Monaco from 'monaco-editor'

/** What `monaco-worker-manager` (used by `monaco-yaml`) asks Monaco for. */
interface LegacyWorkerOptions {
  label: string
  moduleId: string
  createData?: unknown
  host?: object
  keepIdleModels?: boolean
}

type MonacoWorker = Awaited<ReturnType<typeof Monaco.editor.createWebWorker>>

/**
 * `monaco-worker-manager` still calls the pre-0.56 `createWebWorker({ label,
 * moduleId, createData })`. Monaco 0.58 reads `opts.worker` instead, finds
 * none, and quietly falls back to the main editor worker, so every YAML
 * request (hover, completion, validation) fails with "Missing requestHandler
 * or method". Hand the worker `MonacoEnvironment.getWorker` builds to Monaco
 * instead, and send it `createData` the way the worker's `initialize` expects
 * before Monaco's own protocol starts.
 *
 * The result is for `configureMonacoYaml` only; the editor keeps using the
 * real `monaco`.
 */
export function withLegacyWorkerSupport(monaco: typeof Monaco): typeof Monaco {
  const createWebWorker = monaco.editor.createWebWorker as (
    options: unknown,
  ) => MonacoWorker

  return {
    ...monaco,
    editor: {
      ...monaco.editor,
      createWebWorker: (options: LegacyWorkerOptions | { worker: unknown }) => {
        if ('worker' in options) {
          return createWebWorker(options)
        }

        const { label, moduleId, createData, host, keepIdleModels } = options
        const worker = Promise.resolve(
          self.MonacoEnvironment?.getWorker?.(moduleId, label),
        ).then((instance) => {
          if (!instance) {
            throw new Error(`No worker for ${label}`)
          }
          // monaco-worker-manager's worker takes the first message as the
          // signal to start and the second as `createData`.
          instance.postMessage(null)
          instance.postMessage(createData)
          return instance
        })

        return createWebWorker({ worker, host, keepIdleModels })
      },
    },
  } as typeof Monaco
}
