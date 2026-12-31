import { ComponentProps } from 'react'
import { ActivityEntry } from '@/components/activity/activity-entry'
import {
  DefaultHeader,
  MacOSHeader,
  MacOSHeaderLeft,
} from '@/components/window/system-titlebar'
import WindowTitle from '@/components/window/window-title'
import { PlatformMacos } from '@nyanpasu/platform/react'
import HeaderMenu, { HeaderTitleMenu } from './header-menu'
import { useMainCloseGuard } from './use-draft-close-guard'

const APP_NAME = 'Clash Nyanpasu'

const Title = ({ className }: { className?: string }) => {
  return (
    <WindowTitle className={className}>
      <div
        className="text-on-primary-container text-base font-bold text-nowrap"
        data-slot="app-header-logo-name"
        data-tauri-drag-region
      >
        {APP_NAME}
      </div>
    </WindowTitle>
  )
}

export default function Header({ className, ...props }: ComponentProps<'div'>) {
  const beforeClose = useMainCloseGuard()

  return (
    <PlatformMacos
      fallback={
        <DefaultHeader
          actions={<ActivityEntry />}
          beforeClose={beforeClose}
          className={className}
          {...props}
        >
          <Title className="hidden md:flex" />
          <HeaderTitleMenu className="md:hidden" />
          <HeaderMenu className="hidden md:flex" />
        </DefaultHeader>
      }
    >
      <MacOSHeader actions={<ActivityEntry />} className={className} {...props}>
        <MacOSHeaderLeft>
          <HeaderMenu />
        </MacOSHeaderLeft>

        <Title className="hidden md:flex" />
        <HeaderTitleMenu className="md:hidden" />
      </MacOSHeader>
    </PlatformMacos>
  )
}
