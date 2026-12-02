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
import { ProxyButton } from '@/components/settings/system-proxy'
import { useTransparentProxy } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { Link } from '@tanstack/react-router'

export default function TransparentProxyButton() {
  const proxy = useTransparentProxy()
  if (!proxy.visible) return null

  return (
    <div className="col-span-2">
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
          <ProxyButton
            className="w-full"
            isActive={proxy.isActive}
            loading={proxy.isPending}
            disabled={proxy.disabled && !proxy.reason}
          >
            <ShieldRounded />
            <span>{m.settings_clash_transparent_proxy_label()}</span>
            <span className="text-sm font-normal">
              {proxy.mode === 'redir'
                ? m.settings_clash_transparent_proxy_mode_redir()
                : m.settings_clash_transparent_proxy_mode_tproxy()}
            </span>
          </ProxyButton>
        </DialogTrigger>

        <DialogContent surfaceClassName="w-96 max-w-full">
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
    </div>
  )
}
