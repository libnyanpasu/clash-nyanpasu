include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-nyanpasu
PKG_VERSION:=$(if $(NYANPASU_PKG_VERSION),$(NYANPASU_PKG_VERSION),2.0.0)
PKG_RELEASE:=$(if $(NYANPASU_PKG_RELEASE),$(NYANPASU_PKG_RELEASE),1)

LUCI_TITLE:=LuCI support for Clash Nyanpasu
LUCI_DEPENDS:=+nyanpasu +luci-base +nyanpasu-webui
LUCI_EXTRA_DEPENDS:=nyanpasu (=$(PKG_VERSION)-r$(PKG_RELEASE)), nyanpasu-webui (=$(PKG_VERSION)-r$(PKG_RELEASE))
LUCI_PKGARCH:=all

PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=Clash Nyanpasu Contributors

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
