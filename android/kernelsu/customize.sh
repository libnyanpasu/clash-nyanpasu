# Sourced by the KernelSU installer.
# shellcheck disable=SC2034,SC2148

[ "$KSU" = true ] || abort "! This module supports KernelSU only"
[ "$ARCH" = arm64 ] || abort "! This module supports arm64 only (found $ARCH)"
[ "$API" -ge 31 ] || abort "! This module needs Android 12 (API 31) or later (found API $API)"

set_perm_recursive "$MODPATH/bin" 0 0 0755 0755
set_perm_recursive "$MODPATH/core" 0 0 0755 0644
set_perm "$MODPATH/core/mihomo" 0 0 0755
for script in nyanpasu service hot-install action uninstall; do
	set_perm "$MODPATH/$script.sh" 0 0 0755
done

export MODULE_HOT_INSTALL_REQUEST=true
export MODULE_HOT_RUN_SCRIPT=hot-install.sh
