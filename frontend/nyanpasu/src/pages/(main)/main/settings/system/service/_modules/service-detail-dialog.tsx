import { startCase } from 'es-toolkit/compat'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Collapsible, CollapsibleContent } from '@nyanpasu/ui/collapsible'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useDialog,
} from '@nyanpasu/ui/dialog'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { HighlightedCode } from '@/components/ui/highlighted-code'
import { m } from '@/paraglide/messages'
import { useSystemService } from '@nyanpasu/query'
import type {
  CoreControllerInfo,
  CoreState,
  CoreType,
} from '@nyanpasu/rpc/types'

const formatCoreType = (type?: CoreType | null) => {
  if (type == null) {
    return undefined
  }

  return typeof type === 'string' ? type : type.clash
}

const formatCoreState = (state?: CoreState) => {
  if (state == null || state === 'Running') {
    return state
  }

  return state.Stopped ? `Stopped (${state.Stopped})` : 'Stopped'
}

const formatCoreController = (controller?: CoreControllerInfo | null) =>
  controller ? Object.values(controller)[0] : undefined

const ServiceDetailSection = ({
  title,
  items,
}: {
  title: string
  items: { name: string; value?: string | number | null }[]
}) => {
  return (
    <section
      className="col-span-full grid grid-cols-subgrid gap-y-2"
      data-slot="service-detail-section"
    >
      <h3
        className="text-primary col-span-full text-sm font-medium"
        data-slot="service-detail-section-title"
      >
        {title}
      </h3>

      <dl
        className="col-span-full grid grid-cols-subgrid gap-y-1 text-sm leading-6"
        data-slot="service-detail-section-items"
      >
        {items.map(({ name, value }) => (
          <Fragment key={name}>
            <dt className="text-on-surface-variant">{name}</dt>

            <dd className="font-mono break-all select-text">{value ?? '-'}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  )
}

const ServiceDetailRawJson = ({ code }: { code: string }) => {
  const ref = useRef<HTMLDivElement>(null)

  // The block opens below the fields, out of view in a short window.
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  return (
    <div ref={ref} data-slot="service-detail-raw-json">
      <HighlightedCode
        code={code}
        lang="json"
        className="select-text"
        contentProps={{
          className: 'wrap-anywhere whitespace-pre-wrap',
        }}
      />
    </div>
  )
}

/** The troubleshooting details. Must be rendered inside the `Dialog` that opens it. */
export function ServiceDetailDialog() {
  const { open } = useDialog()

  // Sensitive status_service is read only when troubleshooting details are open.
  const { query } = useSystemService({ enabled: open })

  const [showRawJson, setShowRawJson] = useState(false)

  const data = query.data
  const server = data?.server
  const core = server?.core_infos

  const rawJson = useMemo(() => JSON.stringify(data, null, 2), [data])

  return (
    <DialogContent
      size="2xl"
      surfaceClassName="max-h-[90dvh]"
      onOpenAutoFocus={() => setShowRawJson(false)}
    >
      <div className="flex min-h-0 flex-1 flex-col" data-slot="service-detail">
        <DialogHeader>
          <DialogTitle>
            {m.settings_system_proxy_system_service_ctrl_detail()}
          </DialogTitle>
        </DialogHeader>

        <DialogBody className="overflow-hidden p-0">
          <ScrollArea className="min-h-0 flex-1" fade="vertical">
            {/* Sections share one label column through subgrid. */}
            <div
              className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-4 px-4 py-2"
              data-slot="service-detail-sections"
            >
              <ServiceDetailSection
                title={m.settings_system_proxy_system_service_ctrl_detail_service()}
                items={[
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_name(),
                    value: data?.name,
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_status(),
                    value: startCase(data?.status),
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_phase(),
                    value: startCase(data?.phase),
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_service_version(),
                    value: data?.version,
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_server_version(),
                    value: server?.version,
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_compat(),
                    value: startCase(data?.compat.kind),
                  },
                  {
                    name: m.settings_system_proxy_system_service_ctrl_detail_restart_attempts(),
                    value: data?.restart_attempts,
                  },
                ]}
              />

              {core && (
                <ServiceDetailSection
                  title={m.settings_system_proxy_system_service_ctrl_detail_core()}
                  items={[
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_core_type(),
                      value: formatCoreType(core.type),
                    },
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_core_state(),
                      value: formatCoreState(core.state),
                    },
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_core_health(),
                      value: core.health?.state,
                    },
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_core_controller(),
                      value: formatCoreController(core.controller),
                    },
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_core_config_path(),
                      value: core.config_path,
                    },
                  ]}
                />
              )}

              {server && (
                <ServiceDetailSection
                  title={m.settings_system_proxy_system_service_ctrl_detail_paths()}
                  items={[
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_service_data_dir(),
                      value: server.runtime_infos.service_data_dir,
                    },
                    {
                      name: m.settings_system_proxy_system_service_ctrl_detail_service_config_dir(),
                      value: server.runtime_infos.service_config_dir,
                    },
                  ]}
                />
              )}
            </div>

            <div className="px-4">
              <Collapsible open={showRawJson}>
                <CollapsibleContent>
                  <ServiceDetailRawJson code={rawJson} />
                </CollapsibleContent>
              </Collapsible>
            </div>
          </ScrollArea>
        </DialogBody>

        <DialogFooter>
          <DialogClose>{m.common_close()}</DialogClose>

          <Button variant="flat" onClick={() => setShowRawJson((v) => !v)}>
            {showRawJson
              ? m.settings_system_proxy_system_service_ctrl_detail_hide_raw_json()
              : m.settings_system_proxy_system_service_ctrl_detail_show_raw_json()}
          </Button>
        </DialogFooter>
      </div>
    </DialogContent>
  )
}
