import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

const nothing = () => null

/**
 * Commands only a desktop host carries out: buttons that trigger one find it
 * completed cleanly without side effects. `reportWindowReady` is intentionally
 * omitted so `missing()` flags any stray native boot call in demo mode.
 */
export const nativeHandlers: MockHandlers<DemoWorld> = {
  reportFrontendEvents: nothing,
  writeClipboardText: nothing,
  readClipboardText: () => '',
  showNativeNotification: nothing,
  showNativeMessageDialog: () => 'Ok',
  askNativeDialog: () => true,
  openNativeFileDialog: () => null,
  openNativeFolderDialog: () => null,
  openThat: nothing,
  openWebUrl: nothing,
  openAppConfigDir: nothing,
  openAppDataDir: nothing,
  openBackupsDir: nothing,
  openCoreLogsDir: nothing,
  openLogsDir: nothing,
  openCoreDir: nothing,
  openConfigBackup: nothing,
  openRemoteAccessCertificate: nothing,
  flushSystemDnsCache: nothing,
  createMainWindow: nothing,
  createDebugTrayMenuWindow: nothing,
  createEditorWindow: nothing,
  getDetachedSections: () => [],
  openSectionWindow: nothing,
  openSectionInMainWindow: nothing,
  saveWindowSizeState: nothing,
  restartApplication: nothing,
  quitApplication: () => {},
  restartSidecar: nothing,
  invokeUwpTool: nothing,
  collectLogs: nothing,
  setTrayIcon: nothing,
  setWidgetIcon: nothing,
  copyClashEnv: () => {},
  isPortable: () => false,
  isAppimage: () => false,
  isTrayIconSet: () => false,
  isWidgetIconSet: () => false,
  getSystemAccentColor: () => null,
}
