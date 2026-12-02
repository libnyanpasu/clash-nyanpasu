import { WidgetImage } from '@/components/ui/image'
import { m } from '@/paraglide/messages'
import { mutations, queries } from '@/services/rpc'
import { useWidgetIcon } from '@nyanpasu/query'
import {
  ICON_SET_MODES,
  WIDGET_ICON_PRESETS,
} from '../../_modules/icon-set-presets'
import {
  IconSetStoreProvider,
  type IconSetStore,
} from '../../_modules/icon-set-store'
import TrayIconConfig from '../../_modules/tray-icon-config'

// The widget's own icons, which have no transparent proxy state.
const WIDGET_ICON_STORE: IconSetStore = {
  useIcon: useWidgetIcon,
  Image: WidgetImage,
  isSetQuery: (mode) => queries.isWidgetIconSet(mode),
  setIcon: mutations.setWidgetIcon(),
  setIconFromBytes: mutations.setWidgetIconFromBytes(),
  kind: 'widget',
  isSetKey: 'isWidgetIconSet',
  modes: ICON_SET_MODES,
  presets: WIDGET_ICON_PRESETS,
  messages: {
    label: m.settings_nyanpasu_network_statistic_widget_logo_label,
    presetTitle: m.settings_nyanpasu_network_statistic_widget_logo_preset_title,
    setSuccess: m.settings_nyanpasu_network_statistic_widget_logo_set_success,
    setFailed: m.settings_nyanpasu_network_statistic_widget_logo_set_failed,
  },
}

export default function NetworkStatisticWidgetIconConfig() {
  return (
    <IconSetStoreProvider value={WIDGET_ICON_STORE}>
      <TrayIconConfig />
    </IconSetStoreProvider>
  )
}
