#!/bin/sh
# Registered via UCI `firewall.nyanpasu=include` with `option fw4_compatible '1'`.
# Never writes to /etc/nftables.d/*.nft; triggers idempotent reconciliation of the
# independent `table inet nyanpasu` owned by nyanpasu-netd.

[ -x /usr/bin/nyanpasu-netd ] || exit 0
[ -S /tmp/nyanpasu/run/rpc.sock ] || exit 0
[ -f /tmp/nyanpasu/run/tproxy.json ] || exit 0

/usr/bin/nyanpasu-netd reload --config /tmp/nyanpasu/run/tproxy.json >/dev/null 2>&1 || true
