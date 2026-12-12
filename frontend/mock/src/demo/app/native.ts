import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

const nothing = () => null

/**
 * Commands only a desktop can carry out: a button that triggers one finds it
 * done, and nothing happens on the page.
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
  openLogsDir: nothing,
  openCoreDir: nothing,
  openConfigBackup: nothing,
  openRemoteAccessCertificate: nothing,
  flushSystemDnsCache: nothing,
  createMainWindow: nothing,
  createDebugTrayMenuWindow: nothing,
  createEditorWindow: nothing,
  openCandidateConfigWindow: nothing,
  saveWindowSizeState: nothing,
  reportWindowReady: nothing,
  restartApplication: nothing,
  quitApplication: () => {},
  restartSidecar: nothing,
  invokeUwpTool: nothing,
  setTrayIcon: nothing,
  setWidgetIcon: nothing,
  copyClashEnv: () => {},
  isPortable: () => false,
  isAppimage: () => false,
  isTrayIconSet: () => false,
  isWidgetIconSet: () => false,
  getSystemAccentColor: () => null,
}
