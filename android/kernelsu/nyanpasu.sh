#!/system/bin/sh
# Controls the nyanpasu-service daemon. Every other script of the module only calls this one,
# and the app deploys a copy of it where there is no module (android/root/nyanpasu-root.sh).

# Always run under the root manager's BusyBox (KernelSU, Magisk or APatch). Android's own tools
# differ in ways that break this script: its `tr` spins forever when a process exits while its
# cmdline is read.
for BUSYBOX in /data/adb/ksu/bin/busybox /data/adb/magisk/busybox /data/adb/ap/bin/busybox; do
	[ -x "$BUSYBOX" ] || continue
	if ! [ "/proc/$$/exe" -ef "$BUSYBOX" ]; then
		export ASH_STANDALONE=1
		exec "$BUSYBOX" sh "$0" "$@"
	fi
	break
done

MODDIR=$(cd "${NYANPASU_MODULE_DIR:-$(dirname "$0")}" && pwd) || exit 1
APP_ID=moe.elaina.clash.nyanpasu
# The path the app reports for itself: it compares it with the one the daemon was given.
APP_DATA=${NYANPASU_APP_DATA_DIR:-/data/user/0/$APP_ID}
STATE=${NYANPASU_STATE_DIR:-/data/adb/nyanpasu-service}
PIDFILE=$STATE/run/supervisor.pid
# Created by the daemon; only removed here.
SOCKET_DIR=${NYANPASU_SOCKET_DIR:-/dev/nyanpasu-service}
LOG=$STATE/logs/service-output.log
# The log is cut once it exceeds this, keeping its newest half in "$LOG.1".
LOG_LIMIT=1048576
# How often to look at the app's data directory.
POLL=${NYANPASU_POLL_SECONDS:-10}

export SSL_CERT_DIR=/apex/com.android.conscrypt/cacerts
export HOME="$STATE"
export TMPDIR="$STATE/tmp"

prepare() {
	umask 077
	mkdir -p "$STATE/logs" "$STATE/run" "$TMPDIR" &&
		chmod 700 "$STATE"
}

# Prints the live supervisor's pid. The command line check keeps a reused pid from matching.
supervisor_pid() {
	pid=$(cat "$PIDFILE" 2>/dev/null)
	[ -n "$pid" ] || return 1
	case "$(tr '\0' ' ' 2>/dev/null <"/proc/$pid/cmdline")" in
	*"/nyanpasu.sh supervise ") echo "$pid" ;;
	*) return 1 ;;
	esac
}

file_id() {
	stat -L -c '%d:%i' "$1" 2>/dev/null
}

# Remembers which files were launched. A module update moves the old directory away while its
# processes keep running, so they can no longer be found by path.
record_binaries() {
	for binary in bin/nyanpasu-service core/mihomo; do
		file_id "$MODDIR/$binary" >"$STATE/run/${binary##*/}.id"
	done
}

# Prints the pids whose executable is the module's file "$1", current or last launched.
pids_of() {
	ids=" $(file_id "$MODDIR/$1") $(cat "$STATE/run/${1##*/}.id" 2>/dev/null) "
	stat -L -c '%d:%i %n' /proc/[0-9]*/exe 2>/dev/null | while read -r id exe; do
		case "$ids" in
		*" $id "*)
			exe=${exe#/proc/}
			echo "${exe%/exe}"
			;;
		esac
	done
}

# TERM, wait up to "$2" seconds, then KILL every process of the module's binary "$1".
end_processes() {
	pids=$(pids_of "$1")
	[ -n "$pids" ] || return 0
	# shellcheck disable=SC2086
	kill $pids 2>/dev/null
	# By the clock: scanning /proc takes time too, and hot install has 30s in all.
	deadline=$(($(uptime_seconds) + $2))
	while [ "$(uptime_seconds)" -lt "$deadline" ]; do
		sleep 1
		pids=$(pids_of "$1")
		[ -n "$pids" ] || return 0
	done
	# shellcheck disable=SC2086
	kill -KILL $pids 2>/dev/null
	sleep 1
	[ -z "$(pids_of "$1")" ]
}

# Ends the supervisor first, so that nothing restarts what is stopped next.
halt() {
	if pid=$(supervisor_pid); then
		kill "$pid" 2>/dev/null
		waited=0
		while [ "$waited" -lt 2 ] && supervisor_pid >/dev/null; do
			sleep 1
			waited=$((waited + 1))
		done
		pid=$(supervisor_pid) && kill -KILL "$pid" 2>/dev/null
	fi
	rm -f "$PIDFILE"
	failed=0
	end_processes bin/nyanpasu-service 15 || failed=1
	end_processes core/mihomo 3 || failed=1
	[ "$failed" = 0 ] || echo "nyanpasu: some processes could not be stopped" >&2
	return "$failed"
}

start_supervisor() {
	prepare || return 1
	supervisor_pid >/dev/null && return 0
	# Processes left behind by a supervisor that was killed.
	halt || return 1
	(
		# The daemon must not keep the caller's pipes open.
		exec 3>&- 4>&- 5>&- 6>&- 7>&- 8>&- 9>&-
		exec setsid sh "$MODDIR/nyanpasu.sh" supervise </dev/null >/dev/null 2>&1
	) &
	waited=0
	until supervisor_pid >/dev/null; do
		[ "$waited" -lt 3 ] || {
			echo "nyanpasu: the supervisor did not start" >&2
			return 1
		}
		sleep 1
		waited=$((waited + 1))
	done
}

trim_log() {
	size=$(stat -c %s "$LOG" 2>/dev/null) || return 0
	[ "$size" -gt "$LOG_LIMIT" ] || return 0
	# Truncated in place: the daemon appends to this file and keeps it open.
	tail -c $((LOG_LIMIT / 2)) "$LOG" >"$LOG.1"
	: >"$LOG"
}

uptime_seconds() {
	read -r up _ </proc/uptime
	echo "${up%.*}"
}

# The wait before the next restart, from the previous one and how long the service ran:
# 2s doubling to 60s, starting over after a run of 60s.
next_delay() {
	if [ "$1" -eq 0 ] || [ "$2" -ge 60 ]; then
		echo 2
	elif [ "$1" -lt 30 ]; then
		echo $(($1 * 2))
	else
		echo 60
	fi
}

run_service() {
	exec "$MODDIR/bin/nyanpasu-service" server \
		--nyanpasu-config-dir "$APP_DATA/config" \
		--nyanpasu-data-dir "$APP_DATA/data" \
		--nyanpasu-app-dir "$MODDIR/core" \
		--service
}

# False until the app is installed, has been launched once and its storage is unlocked.
app_ready() {
	[ -d "$APP_DATA/config" ] && [ -d "$APP_DATA/data" ]
}

# The daemon serves the user that owns this directory, as found when it started.
app_owner() {
	stat -c %u "$APP_DATA/data" 2>/dev/null
}

# Watches the service "$1", launched for the app owner "$2". Ends by itself after the service
# does. Never signal it: Android's sh answers a TERM in a subshell by signalling its whole
# process group, the supervisor included.
watch_service() {
	ticks=0
	while kill -0 "$1" 2>/dev/null; do
		# The app was removed or reinstalled.
		if [ "$(app_owner)" != "$2" ]; then
			kill "$1" 2>/dev/null
			sleep "$POLL"
			kill -KILL "$1" 2>/dev/null
			break
		fi
		[ $((ticks % 6)) -ne 0 ] || trim_log
		ticks=$((ticks + 1))
		sleep "$POLL"
	done
}

supervise() {
	prepare || return 1
	# Exactly one supervisor: only the one that creates the pid file goes on.
	(
		set -C
		echo $$ >"$PIDFILE"
	) 2>/dev/null || return 0
	cd / || return 1
	sleeper=
	# shellcheck disable=SC2064,SC2086
	trap 'kill $sleeper 2>/dev/null; rm -f "$PIDFILE"; exit 0' HUP INT TERM
	delay=0
	while :; do
		# A service that died may have left its core running.
		end_processes core/mihomo 3
		until app_ready; do
			sleep "$POLL" &
			sleeper=$!
			wait "$sleeper"
			sleeper=
		done
		owner=$(app_owner)
		record_binaries
		began=$(uptime_seconds)
		run_service </dev/null >>"$LOG" 2>&1 &
		service=$!
		watch_service "$service" "$owner" &
		wait "$service"
		code=$?
		trim_log
		if [ "$(app_owner)" != "$owner" ]; then
			echo "supervisor: the app's data directory changed, starting over" >>"$LOG"
			delay=0
			continue
		fi
		delay=$(next_delay "$delay" $(($(uptime_seconds) - began)))
		echo "supervisor: the service exited with status $code, restarting in ${delay}s" >>"$LOG"
		sleep "$delay" &
		sleeper=$!
		wait "$sleeper"
		sleeper=
	done
}

status() {
	service=$(pids_of bin/nyanpasu-service | tr '\n' ' ')
	if pid=$(supervisor_pid); then
		echo "supervisor: running (pid $pid)"
	else
		echo "supervisor: stopped"
	fi
	[ ! -e "$STATE/disabled" ] || echo "start at boot: no (stopped by the user)"
	if [ -n "$service" ]; then
		echo "service: running (pid ${service% })"
		return 0
	fi
	echo "service: not running"
	if [ -n "$pid" ] && ! app_ready; then
		if [ -d "$APP_DATA" ]; then
			echo "waiting for the app: it has not been opened yet."
		else
			echo "waiting for the app: it is not installed, or the phone has not been unlocked since boot."
		fi
	fi
	return 1
}

fail() {
	echo "nyanpasu: $1" >&2
	exit 1
}

start() {
	prepare && rm -f "$STATE/disabled" && start_supervisor
}

# The manager's Action button, its only way to start a stopped service.
open_app() {
	start || fail "cannot start the service"
	pm path "$APP_ID" >/dev/null 2>&1 || fail "the app is not installed"
	# `am` can exit 0 on failure.
	result=$(am start -n "$APP_ID/.MainActivity" 2>&1) || result=Error
	case "$result" in
	*Error*) fail "cannot open the app" ;;
	esac
	echo "Opened the app."
}

case "${1:-}" in
start)
	start
	;;
stop)
	prepare && : >"$STATE/disabled" && halt
	;;
restart)
	halt && start
	;;
# Boot and hot install: replace whatever runs, unless the user stopped or disabled it.
resume)
	prepare && halt || exit 1
	[ -e "$STATE/disabled" ] || [ -e "$MODDIR/disable" ] || start_supervisor
	;;
status)
	status
	;;
supervise)
	supervise
	;;
open)
	open_app
	;;
purge)
	halt && rm -rf "$STATE" "$SOCKET_DIR"
	;;
*)
	echo "usage: nyanpasu.sh start|stop|restart|status|supervise|resume|open|purge" >&2
	exit 2
	;;
esac
