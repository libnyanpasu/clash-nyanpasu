#!/system/bin/sh
# Deploys and controls nyanpasu-service on a rooted phone without the root module. The app runs
# it as root with `su -c "sh -s <action> <native-lib-dir>"`, feeding it on stdin after a
# definition of `control_script`, which prints android/kernelsu/nyanpasu.sh.
#
# Exit codes: 0 ok, 20 the root module manages the service, 21 nothing is deployed, anything
# else is a failure explained on stderr.
#
# It runs under whatever `sh` the root manager gives, so only the control script may rely on
# BusyBox.

STATE=${NYANPASU_STATE_DIR:-/data/adb/nyanpasu-service}
# Laid out like the module, so that the same control script serves both.
APP=$STATE/app
NEW=$STATE/app.new
OLD=$STATE/app.old
MODULE=${NYANPASU_MODULE_DIR:-/data/adb/modules/nyanpasu}
# Overridden by tests, which do not run as root.
OWNER=${NYANPASU_OWNER:-0:0}

fail() {
	echo "nyanpasu: $1" >&2
	exit 1
}

# A disabled or removed module does not manage the service.
module_manages() {
	[ -d "$MODULE" ] && [ ! -e "$MODULE/disable" ] && [ ! -e "$MODULE/remove" ]
}

refuse_module() {
	module_manages || return 0
	echo "nyanpasu: the root module manages the service" >&2
	exit 20
}

# Runs the action "$2" of the control script in the directory "$1".
control() {
	NYANPASU_MODULE_DIR=$1 sh "$1/nyanpasu.sh" "$2"
}

stage() {
	rm -rf "$NEW" "$OLD" &&
		mkdir -p "$NEW/bin" "$NEW/core" &&
		cp "$LIB/libnyanpasu_service.so" "$NEW/bin/nyanpasu-service" &&
		cp "$LIB/libmihomo.so" "$NEW/core/mihomo" &&
		control_script >"$NEW/nyanpasu.sh" &&
		[ -s "$NEW/nyanpasu.sh" ] &&
		chown -R "$OWNER" "$NEW" &&
		chmod 755 "$NEW" "$NEW/bin" "$NEW/core" "$NEW/nyanpasu.sh" \
			"$NEW/bin/nyanpasu-service" "$NEW/core/mihomo"
}

# Puts back what ran before a deployment that failed, then exits with "$1".
abandon() {
	rm -rf "$NEW"
	if [ -n "$was_running" ] && [ -f "$APP/nyanpasu.sh" ]; then
		control "$APP" start
	elif [ -z "$was_stopped" ]; then
		rm -f "$STATE/disabled"
	fi
	fail "$1"
}

deploy() {
	for source in "$LIB/libnyanpasu_service.so" "$LIB/libmihomo.so"; do
		[ -f "$source" ] && [ -s "$source" ] || fail "missing or empty: $source"
	done
	mkdir -p "$STATE" && chmod 700 "$STATE" || fail "cannot create $STATE"
	stage || {
		rm -rf "$NEW"
		fail "cannot prepare the new files"
	}

	# The deployed script knows the files it launched. Without one, the new script still finds
	# what is left of an earlier one by the ids kept in the state directory.
	runner=$NEW
	[ ! -f "$APP/nyanpasu.sh" ] || runner=$APP
	was_stopped=
	[ ! -e "$STATE/disabled" ] || was_stopped=1
	was_running=
	case $(control "$runner" status 2>/dev/null) in
	*"supervisor: running"*) was_running=1 ;;
	esac
	control "$runner" stop || abandon "cannot stop the running service"

	if [ -d "$APP" ]; then
		mv "$APP" "$OLD" || abandon "cannot move the old files away"
	fi
	mv "$NEW" "$APP" || {
		[ ! -d "$OLD" ] || mv "$OLD" "$APP"
		abandon "cannot put the new files in place"
	}
	rm -rf "$OLD"
	control "$APP" start || fail "cannot start the service"
}

main() {
	action=${1:-}
	LIB=${2:-}
	case "$action" in
	install | update)
		refuse_module
		[ -n "$LIB" ] || fail "no native library directory given"
		deploy
		;;
	start | stop)
		if module_manages; then
			control "$MODULE" "$action"
			return
		fi
		[ -f "$APP/nyanpasu.sh" ] || {
			echo "nyanpasu: the service is not installed" >&2
			exit 21
		}
		control "$APP" "$action"
		;;
	uninstall)
		refuse_module
		# `purge` deletes the whole state directory, the running control script included.
		if [ -f "$APP/nyanpasu.sh" ]; then
			control "$APP" purge || fail "cannot uninstall the service"
		fi
		rm -rf "$APP" "$NEW" "$OLD" || fail "cannot delete $APP"
		;;
	*)
		echo "usage: sh -s install|update|start|stop|uninstall <native-lib-dir>" >&2
		exit 2
		;;
	esac
}

# The script itself arrives on stdin: nothing it runs may read from there.
main "$@" </dev/null; exit
