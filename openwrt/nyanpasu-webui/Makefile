include $(TOPDIR)/rules.mk

PKG_NAME:=nyanpasu-webui
PKG_VERSION:=$(if $(NYANPASU_PKG_VERSION),$(NYANPASU_PKG_VERSION),2.0.0)
PKG_RELEASE:=$(if $(NYANPASU_PKG_RELEASE),$(NYANPASU_PKG_RELEASE),1)

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=Clash Nyanpasu Contributors
PKGARCH:=all

include $(INCLUDE_DIR)/package.mk

NYANPASU_WEBUI_DIST?=$(CURDIR)/dist

define Package/nyanpasu-webui
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Web Servers/Proxies
  TITLE:=Pre-compressed React WebUI static assets for Clash Nyanpasu
  URL:=https://github.com/libnyanpasu/clash-nyanpasu
  DEPENDS:=+nyanpasu
  EXTRA_DEPENDS:=nyanpasu (=$(PKG_VERSION)-r$(PKG_RELEASE))
  PKGARCH:=all
endef

define Package/nyanpasu-webui/description
  Architecture-independent pre-compressed (.gz) React WebUI bundle served by
  nyanpasu-server over LAN HTTPS on OpenWrt / ImmortalWrt.
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Configure
endef

define Build/Compile
	test -d "$(NYANPASU_WEBUI_DIST)" || (echo "Missing $(NYANPASU_WEBUI_DIST)" >&2; exit 1)
	test -f "$(NYANPASU_WEBUI_DIST)/index.html.gz" -o -f "$(NYANPASU_WEBUI_DIST)/index.html" || (echo "Missing index.html(.gz) in $(NYANPASU_WEBUI_DIST)" >&2; exit 1)
endef

define Package/nyanpasu-webui/install
	$(INSTALL_DIR) $(1)/usr/share/nyanpasu/webui
	$(CP) $(NYANPASU_WEBUI_DIST)/. $(1)/usr/share/nyanpasu/webui/
endef

$(eval $(call BuildPackage,nyanpasu-webui))
