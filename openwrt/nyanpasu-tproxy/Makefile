include $(TOPDIR)/rules.mk

PKG_NAME:=nyanpasu-tproxy
PKG_VERSION:=$(if $(NYANPASU_PKG_VERSION),$(NYANPASU_PKG_VERSION),2.0.0)
PKG_RELEASE:=$(if $(NYANPASU_PKG_RELEASE),$(NYANPASU_PKG_RELEASE),1)

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=Clash Nyanpasu Contributors

include $(INCLUDE_DIR)/package.mk

NYANPASU_PREBUILT_DIR?=$(CURDIR)/prebuilt/$(ARCH)

define Package/nyanpasu-tproxy
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=OpenWrt transparent proxy & DNS capture helper for Clash Nyanpasu
  URL:=https://github.com/libnyanpasu/clash-nyanpasu
  DEPENDS:=+nyanpasu +kmod-nft-tproxy +kmod-nft-socket +kmod-tun +ip-full +conntrack @(x86_64||aarch64)
  EXTRA_DEPENDS:=nyanpasu (=$(PKG_VERSION)-r$(PKG_RELEASE))
endef

define Package/nyanpasu-tproxy/description
  Lean privileged OpenWrt network data-plane helper (nyanpasu-netd) managing
  the independent nftables table (table inet nyanpasu), policy routing,
  Mode B / Mode A DNS capture, fw4 include, and hotplug integration while
  keeping nyanpasu-server unprivileged.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Configure
endef

define Build/Compile
	test -x "$(NYANPASU_PREBUILT_DIR)/nyanpasu-netd" || (echo "Missing $(NYANPASU_PREBUILT_DIR)/nyanpasu-netd" >&2; exit 1)
endef

define Package/nyanpasu-tproxy/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) $(NYANPASU_PREBUILT_DIR)/nyanpasu-netd $(1)/usr/bin/nyanpasu-netd

	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/nyanpasu-netd.init $(1)/etc/init.d/nyanpasu-netd

	$(INSTALL_DIR) $(1)/usr/share/nyanpasu
	$(INSTALL_BIN) ./files/fw4-include.sh $(1)/usr/share/nyanpasu/fw4-include.sh

	$(INSTALL_DIR) $(1)/etc/hotplug.d/iface
	$(INSTALL_BIN) ./files/99-nyanpasu.hotplug $(1)/etc/hotplug.d/iface/99-nyanpasu

	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/98-nyanpasu-fw4.uci-defaults $(1)/etc/uci-defaults/98-nyanpasu-fw4
endef

define Package/nyanpasu-tproxy/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
if ! uci -q get firewall.nyanpasu >/dev/null 2>&1; then
	uci -q batch <<-EOF
		set firewall.nyanpasu=include
		set firewall.nyanpasu.type='script'
		set firewall.nyanpasu.path='/usr/share/nyanpasu/fw4-include.sh'
		set firewall.nyanpasu.fw4_compatible='1'
		set firewall.nyanpasu.enabled='1'
		commit firewall
	EOF
fi
exit 0
endef

define Package/nyanpasu-tproxy/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
[ -x /etc/init.d/nyanpasu-netd ] && /etc/init.d/nyanpasu-netd stop >/dev/null 2>&1 || true
[ -x /usr/bin/nyanpasu-netd ] && /usr/bin/nyanpasu-netd cleanup >/dev/null 2>&1 || true
uci -q delete firewall.nyanpasu && uci -q commit firewall || true
exit 0
endef

$(eval $(call BuildPackage,nyanpasu-tproxy))
