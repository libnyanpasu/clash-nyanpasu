/**
 * Pages about features an OpenWrt router does not have: it runs no desktop, `procd` owns the
 * service, and the package manager updates the app.
 */
const PAGES_ABSENT_ON_OPENWRT = [
  '/main/settings/system/service',
  '/main/settings/system/proxy/guard',
  '/main/settings/system/proxy/network-rules',
  '/main/settings/nyanpasu/tray',
  '/main/settings/nyanpasu/widget',
  '/main/settings/nyanpasu/shortcuts',
  '/main/settings/sync',
  '/main/settings/about/updates',
]

/** Whether `pathname` is one of those pages or below it. */
export function isAbsentOnOpenwrt(pathname: string) {
  return PAGES_ABSENT_ON_OPENWRT.some(
    (page) => pathname === page || pathname.startsWith(`${page}/`),
  )
}
