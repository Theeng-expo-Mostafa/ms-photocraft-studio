// In isolated cloud desktops Xorg cannot attach to Mesa's SysV segments.
// Let Gallium fall back to ordinary buffers, only for the launched editor.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <string.h>
#include <sys/shm.h>

int shmget(key_t key, size_t size, int flags) {
    Dl_info caller;
    if (key == IPC_PRIVATE && dladdr(__builtin_return_address(0), &caller)
        && caller.dli_fname && strstr(caller.dli_fname, "libgallium")) {
        errno = ENOSYS;
        return -1;
    }
    int (*original)(key_t, size_t, int) = dlsym(RTLD_NEXT, "shmget");
    if (original) return original(key, size, flags);
    errno = ENOSYS;
    return -1;
}
