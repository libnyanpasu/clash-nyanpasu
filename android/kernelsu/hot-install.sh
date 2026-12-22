#!/system/bin/sh
# Run by KernelSU once a hot-installed version is in place; stops the old instance first.
exec sh "${0%/*}/nyanpasu.sh" resume
