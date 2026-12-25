include $(TOPDIR)/rules.mk

PKG_NAME:=nyanpasu
PKG_VERSION:=$(if $(NYANPASU_PKG_VERSION),$(NYANPASU_PKG_VERSION),2.0.0)
PKG_RELEASE:=$(if $(NYANPASU_PKG_RELEASE),$(NYANPASU_PKG_RELEASE),1)

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=Clash Nyanpasu Contributors

include $(INCLUDE_DIR)/package.mk

NYANPASU_PREBUILT_DIR?=$(CURDIR)/prebuilt/$(ARCH)

define Package/nyanpasu
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=Clash Nyanpasu headless daemon and local admin CLI
  URL:=https://github.com/libnyanpasu/clash-nyanpasu
  DEPENDS:=+ca-bundle @(x86_64||aarch64)
  # Older frontend packages depend on nyanpasu without a version, so only a conflict makes apk
  # upgrade them together with it. opkg has no such dependency syntax.
  EXTRA_DEPENDS:=$(if $(CONFIG_USE_APK),!nyanpasu-webui (<$(PKG_VERSION)-r$(PKG_RELEASE))$(comma) !luci-app-nyanpasu (<$(PKG_VERSION)-r$(PKG_RELEASE)))
  USERID:=nyanpasu=650:nyanpasu=650
endef

define Package/nyanpasu/description
  Clash Nyanpasu headless proxy management daemon (nyanpasu-server), local
  management CLI (nyanpasu-cli), and native async rpcd exec bridge
  (/usr/libexec/rpcd/nyanpasu) for OpenWrt / ImmortalWrt.
endef

define Package/nyanpasu/conffiles
/etc/config/nyanpasu
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Configure
endef

define Build/Compile
	test -x "$(NYANPASU_PREBUILT_DIR)/nyanpasu-server" || (echo "Missing $(NYANPASU_PREBUILT_DIR)/nyanpasu-server" >&2; exit 1)
	test -x "$(NYANPASU_PREBUILT_DIR)/nyanpasu-cli" || (echo "Missing $(NYANPASU_PREBUILT_DIR)/nyanpasu-cli" >&2; exit 1)
	test -x "$(NYANPASU_PREBUILT_DIR)/nyanpasu-rpcd" || (echo "Missing $(NYANPASU_PREBUILT_DIR)/nyanpasu-rpcd" >&2; exit 1)
endef

define Package/nyanpasu/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) $(NYANPASU_PREBUILT_DIR)/nyanpasu-server $(1)/usr/bin/nyanpasu-server
	$(INSTALL_BIN) $(NYANPASU_PREBUILT_DIR)/nyanpasu-cli $(1)/usr/bin/nyanpasu-cli

	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) $(NYANPASU_PREBUILT_DIR)/nyanpasu-rpcd $(1)/usr/libexec/rpcd/nyanpasu

	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/nyanpasu.init $(1)/etc/init.d/nyanpasu

	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files/nyanpasu.config $(1)/etc/config/nyanpasu

	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/97-nyanpasu-core.uci-defaults $(1)/etc/uci-defaults/97-nyanpasu-core

	$(INSTALL_DIR) $(1)/lib/upgrade/keep.d
	$(INSTALL_DATA) ./files/nyanpasu.keep $(1)/lib/upgrade/keep.d/nyanpasu

	$(INSTALL_DIR) $(1)/etc/nyanpasu/config $(1)/etc/nyanpasu/data
endef

define Package/nyanpasu/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
mkdir -p /etc/nyanpasu/config /etc/nyanpasu/data
chown -h 650:650 /etc/nyanpasu /etc/nyanpasu/config /etc/nyanpasu/data 2>/dev/null || true
chmod 0750 /etc/nyanpasu /etc/nyanpasu/config /etc/nyanpasu/data 2>/dev/null || true
[ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd reload >/dev/null 2>&1 || true
# An upgrade removed the restart_cron entry in prerm; restore it while the service runs.
/etc/init.d/nyanpasu running >/dev/null 2>&1 && /etc/init.d/nyanpasu cron_sync >/dev/null 2>&1 || true
exit 0
endef

define Package/nyanpasu/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
# Never leave a crontab line that restarts a service that is about to be removed.
[ -x /etc/init.d/nyanpasu ] && /etc/init.d/nyanpasu cron_remove >/dev/null 2>&1 || true
exit 0
endef

$(eval $(call BuildPackage,nyanpasu))
