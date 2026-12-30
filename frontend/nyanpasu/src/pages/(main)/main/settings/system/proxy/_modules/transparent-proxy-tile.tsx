import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { Button } from '@nyanpasu/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@nyanpasu/ui/dialog'
import { useTransparentProxy } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { Link } from '@tanstack/react-router'
import CaptureTile from './capture-tile'

export default function TransparentProxyTile() {
  const proxy = useTransparentProxy()
  if (!proxy.visible) return null

  const unavailable = !proxy.isActive && proxy.disabled && Boolean(proxy.reason)
  const description = unavailable
    ? proxy.reason
    : !proxy.isActive
      ? m.settings_system_proxy_capture_transparent_proxy_description()
      : proxy.mode === 'redir'
        ? m.settings_clash_transparent_proxy_mode_redir()
        : m.settings_clash_transparent_proxy_mode_tproxy()

  return (
    <Dialog>
      <DialogTrigger
        asChild
        onClick={(event) => {
          if (!proxy.disabled) {
            event.preventDefault()
            proxy.execute()
          }
        }}
      >
        <CaptureTile
          icon={<ShieldRounded />}
          label={m.settings_clash_transparent_proxy_label()}
          description={description}
          active={proxy.isActive}
          pending={proxy.isPending}
          unavailable={unavailable}
          disabled={proxy.disabled && !proxy.reason}
        />
      </DialogTrigger>

      <DialogContent surfaceClassName="w-[min(24rem,calc(100vw-2rem))]">
        <DialogHeader>
          <DialogTitle>
            {m.settings_clash_transparent_proxy_label()}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription>{proxy.reason}</DialogDescription>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button>{m.common_cancel()}</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button variant="flat" asChild>
              <Link
                className="flex items-center justify-center"
                to={
                  proxy.serviceModeEnabled
                    ? '/main/settings/clash/network'
                    : '/main/settings/system/service'
                }
              >
                {proxy.serviceModeEnabled
                  ? m.settings_label_network()
                  : m.settings_label_service()}
              </Link>
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
