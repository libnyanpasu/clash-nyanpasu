#!/system/bin/sh
# Late-start boot script. It does not wait for unlock or boot_completed: the supervisor itself
# waits until the app's data directories can be seen.
exec sh "${0%/*}/nyanpasu.sh" resume
