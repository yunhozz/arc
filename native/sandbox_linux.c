/*
 * arc-sandbox: applies Landlock and seccomp without privileges, then execve()s one program.
 *
 *   arc-sandbox --check
 *   arc-sandbox --print-rules --exec-root <dir> --data-dir <dir>
 *   arc-sandbox --exec-root <dir> --data-dir <dir> -- <program> [args...]
 *
 * Every setup failure exits before execve; the program never runs with fewer restrictions.
 * The build image may lack <linux/landlock.h>, so kernel constants are defined here.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/filter.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

enum {
    EXIT_USAGE = 64,
    EXIT_LANDLOCK = 65,
    EXIT_SECCOMP = 66,
    EXIT_SETUP = 67,
    EXIT_EXEC = 127,
};

/* Landlock */
#define ARC_SYS_LANDLOCK_CREATE_RULESET 444
#define ARC_SYS_LANDLOCK_ADD_RULE 445
#define ARC_SYS_LANDLOCK_RESTRICT_SELF 446
#define ARC_LANDLOCK_CREATE_RULESET_VERSION 1
#define ARC_LANDLOCK_RULE_PATH_BENEATH 1

#define ARC_FS_EXECUTE UINT64_C(0x0001)
#define ARC_FS_WRITE_FILE UINT64_C(0x0002)
#define ARC_FS_READ_FILE UINT64_C(0x0004)
#define ARC_FS_READ_DIR UINT64_C(0x0008)
#define ARC_FS_TRUNCATE UINT64_C(0x4000)
#define ARC_FS_IOCTL_DEV UINT64_C(0x8000)
#define ARC_FS_RESOLVE_UNIX UINT64_C(0x10000)
#define ARC_FS_ABI1 UINT64_C(0x1fff)
#define ARC_FS_REFER UINT64_C(0x2000)

/* Rights the kernel accepts on a rule whose target is not a directory. */
#define ARC_FS_FILE_RIGHTS \
    (ARC_FS_EXECUTE | ARC_FS_WRITE_FILE | ARC_FS_READ_FILE | ARC_FS_TRUNCATE | ARC_FS_IOCTL_DEV)

#define ARC_READ (ARC_FS_READ_FILE | ARC_FS_READ_DIR)
#define ARC_READ_EXECUTE (ARC_READ | ARC_FS_EXECUTE)
/* Read, write, create and remove files, directories, symlinks and sockets; refer and truncate. */
#define ARC_DATA_DIR UINT64_C(0x73be)

struct arc_ruleset_attr {
    uint64_t handled_access_fs;
    uint64_t handled_access_net; /* ABI 4: bind and connect TCP. No port is ever allowed. */
    uint64_t scoped;             /* ABI 6: abstract unix sockets and signals. */
};

struct arc_path_beneath_attr {
    uint64_t allowed_access;
    int32_t parent_fd;
} __attribute__((packed));

/* seccomp */
#define ARC_SECCOMP_MODE_FILTER 2
#define ARC_RET_KILL_PROCESS 0x80000000U
#define ARC_RET_ERRNO 0x00050000U
#define ARC_RET_ALLOW 0x7fff0000U
#define ARC_X32_SYSCALL_BIT 0x40000000U

#define ARC_AF_UNIX 1
#define ARC_AF_NETLINK 16
#define ARC_NETLINK_ROUTE 0
#define ARC_SOCK_STREAM 1
#define ARC_SOCK_SEQPACKET 5
#define ARC_SOCK_FLAGS (0x80000U /* SOCK_CLOEXEC */ | 0x800U /* SOCK_NONBLOCK */)

#define ARC_SYS_IO_URING_SETUP 425
#define ARC_SYS_IO_URING_ENTER 426
#define ARC_SYS_IO_URING_REGISTER 427

#if defined(__x86_64__)
#define ARC_AUDIT_ARCH 0xc000003eU
#define ARC_SYS_SOCKET 41
#define ARC_SYS_CONNECT 42
#define ARC_SYS_SOCKETPAIR 53
#elif defined(__aarch64__) && __BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__
#define ARC_AUDIT_ARCH 0xc00000b7U
#define ARC_SYS_SOCKET 198
#define ARC_SYS_SOCKETPAIR 199
#define ARC_SYS_CONNECT 203
#else
#error Unsupported arc-sandbox architecture
#endif

/* Offsets into struct seccomp_data. Arguments are read as their low 32 bits (little endian). */
#define ARC_DATA_NR 0
#define ARC_DATA_ARCH 4
#define ARC_DATA_ARG(index) (16 + 8 * (index))

struct fixed_rule {
    const char *path;
    uint64_t rights;
};

/* Rights outside the handled set, and directory rights on files, are dropped per rule. */
static const struct fixed_rule fixed_rules[] = {
    {"/dev", ARC_READ | ARC_FS_IOCTL_DEV},
    {"/dev/null", ARC_FS_WRITE_FILE},
    {"/lib", ARC_READ_EXECUTE},
    {"/lib64", ARC_READ_EXECUTE},
    {"/usr/lib", ARC_READ_EXECUTE},
    {"/usr/lib64", ARC_READ_EXECUTE},
    {"/usr/local/lib", ARC_READ_EXECUTE},
    {"/proc", ARC_READ},
    {"/sys/devices/system/cpu", ARC_READ},
    {"/etc/fonts", ARC_READ},
    {"/usr/share/fonts", ARC_READ},
    {"/usr/share/fontconfig", ARC_READ},
    {"/usr/share/glib-2.0/schemas", ARC_READ},
    {"/etc/ld.so.cache", ARC_READ},
    {"/etc/resolv.conf", ARC_READ},
    {"/etc/hosts", ARC_READ},
    {"/etc/nsswitch.conf", ARC_READ},
    {"/etc/localtime", ARC_READ},
};

static int fail(int code, const char *what, int error) {
    fprintf(stderr, "arc-sandbox: %s%s%s\n", what, error ? ": " : "", error ? strerror(error) : "");
    return code;
}

static long landlock_abi(void) {
    return syscall(ARC_SYS_LANDLOCK_CREATE_RULESET, NULL, 0, ARC_LANDLOCK_CREATE_RULESET_VERSION);
}

/* Rights of ABIs newer than these are unknown here and stay unhandled. */
static struct arc_ruleset_attr handled_for(long abi) {
    struct arc_ruleset_attr attr = {ARC_FS_ABI1 | ARC_FS_REFER | ARC_FS_TRUNCATE, 0, 0};
    if (abi >= 4) attr.handled_access_net = 1 | 2;
    if (abi >= 5) attr.handled_access_fs |= ARC_FS_IOCTL_DEV;
    if (abi >= 6) attr.scoped = 1 | 2;
    if (abi >= 9) attr.handled_access_fs |= ARC_FS_RESOLVE_UNIX; /* Granted to no path. */
    return attr;
}

/*
 * Adds one rule, or prints it when ruleset is negative. The row and the rule both use the
 * resolved path. Only an absent optional path is skipped.
 */
static int apply_rule(int ruleset, const char *path, uint64_t rights, uint64_t handled, int required) {
    char *resolved = realpath(path, NULL);
    if (!resolved) {
        if (errno == ENOENT && !required) return 0;
        return fail(EXIT_SETUP, "cannot resolve an allowed path", errno);
    }
    int status = 0;
    struct stat info;
    int fd = open(resolved, O_PATH | O_CLOEXEC);
    if (fd < 0 || fstat(fd, &info) < 0) {
        status = fail(EXIT_SETUP, "cannot open an allowed path", errno);
    } else {
        if (!S_ISDIR(info.st_mode)) rights &= ARC_FS_FILE_RIGHTS;
        rights &= handled;
        if (ruleset < 0) {
            printf("0x%llx %s\n", (unsigned long long)rights, resolved);
        } else {
            struct arc_path_beneath_attr rule = {rights, fd};
            if (syscall(ARC_SYS_LANDLOCK_ADD_RULE, ruleset, ARC_LANDLOCK_RULE_PATH_BENEATH, &rule, 0) < 0)
                status = fail(EXIT_SETUP, "cannot add a Landlock rule", errno);
        }
    }
    if (fd >= 0) close(fd);
    free(resolved);
    return status;
}

static int apply_rules(int ruleset, const char *exec_root, const char *data_dir, uint64_t handled) {
    int status = apply_rule(ruleset, exec_root, ARC_READ_EXECUTE, handled, 1);
    if (!status) status = apply_rule(ruleset, data_dir, ARC_DATA_DIR, handled, 1);
    for (size_t i = 0; !status && i < sizeof(fixed_rules) / sizeof(fixed_rules[0]); i++)
        status = apply_rule(ruleset, fixed_rules[i].path, fixed_rules[i].rights, handled, 0);
    return status;
}

/* Default ALLOW. Returns non-zero when the filter cannot be installed; needs no_new_privs. */
static int install_seccomp(void) {
    static struct sock_filter filter[] = {
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARCH),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_AUDIT_ARCH, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_KILL_PROCESS),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_NR),
#if defined(__x86_64__)
        BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, ARC_X32_SYSCALL_BIT, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_KILL_PROCESS),
#endif
        /* socket(): NETLINK_ROUTE and connection-oriented AF_UNIX only. */
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_SOCKET, 0, 12),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARG(0)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_AF_UNIX, 0, 5),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARG(1)),
        BPF_STMT(BPF_ALU | BPF_AND | BPF_K, ~ARC_SOCK_FLAGS),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SOCK_STREAM, 6, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SOCK_SEQPACKET, 5, 0),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ERRNO | EACCES),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_AF_NETLINK, 0, 2),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARG(2)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_NETLINK_ROUTE, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ERRNO | EACCES),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ALLOW),
        /* connect(): never. */
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_CONNECT, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ERRNO | EACCES),
        /* socketpair(): connection-oriented AF_UNIX only; a paired datagram socket can still sendto a pathname. */
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_SOCKETPAIR, 0, 8),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARG(0)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_AF_UNIX, 0, 4),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARC_DATA_ARG(1)),
        BPF_STMT(BPF_ALU | BPF_AND | BPF_K, ~ARC_SOCK_FLAGS),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SOCK_STREAM, 2, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SOCK_SEQPACKET, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ERRNO | EACCES),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ALLOW),
        /* io_uring would bypass the socket rules. */
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_IO_URING_SETUP, 3, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_IO_URING_ENTER, 2, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, ARC_SYS_IO_URING_REGISTER, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ALLOW),
        BPF_STMT(BPF_RET | BPF_K, ARC_RET_ERRNO | ENOSYS),
    };
    struct sock_fprog program = {sizeof(filter) / sizeof(filter[0]), filter};
    return prctl(PR_SET_SECCOMP, ARC_SECCOMP_MODE_FILTER, &program);
}

/* Reports the Landlock ABI after trying the seccomp filter in a child. */
static int check(void) {
    long abi = landlock_abi();
    if (abi < 3) return fail(EXIT_LANDLOCK, "landlock_unavailable", abi < 0 ? errno : 0);
    pid_t child = fork();
    if (child < 0) return fail(EXIT_SETUP, "cannot fork", errno);
    if (child == 0) _exit(prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) || install_seccomp() ? 1 : 0);
    int status;
    pid_t waited;
    do waited = waitpid(child, &status, 0);
    while (waited < 0 && errno == EINTR);
    if (waited < 0) return fail(EXIT_SETUP, "cannot wait", errno);
    if (!WIFEXITED(status) || WEXITSTATUS(status)) return fail(EXIT_SECCOMP, "seccomp_unavailable", 0);
    printf("landlock-abi %ld\n", abi);
    return 0;
}

/* Resolves an existing directory argument; returns 0 or the exit code. */
static int directory(const char *path, char **resolved) {
    if (path[0] != '/') return fail(EXIT_USAGE, "directories must be absolute paths", 0);
    struct stat info;
    *resolved = realpath(path, NULL);
    if (!*resolved || stat(*resolved, &info) < 0) return fail(EXIT_SETUP, "cannot resolve a directory", errno);
    if (!S_ISDIR(info.st_mode)) return fail(EXIT_SETUP, "cannot resolve a directory", ENOTDIR);
    return 0;
}

static int inside(const char *root, const char *path) {
    size_t length = strlen(root);
    if (!strcmp(root, "/")) return 1;
    return !strncmp(path, root, length) && path[length] == '/';
}

static int usage(void) {
    return fail(EXIT_USAGE,
        "usage: arc-sandbox --check | [--print-rules] --exec-root <dir> --data-dir <dir> [-- <program> [args...]]",
        0);
}

int main(int argc, char **argv) {
    if (argc == 2 && !strcmp(argv[1], "--check")) return check();

    int print = argc > 1 && !strcmp(argv[1], "--print-rules");
    const char *exec_argument = NULL;
    const char *data_argument = NULL;
    int i = 1 + print;
    for (; i < argc && strcmp(argv[i], "--"); i += 2) {
        const char **slot = !strcmp(argv[i], "--exec-root") ? &exec_argument
            : !strcmp(argv[i], "--data-dir") ? &data_argument : NULL;
        if (!slot || *slot || i + 1 >= argc) return usage();
        *slot = argv[i + 1];
    }
    if (!exec_argument || !data_argument) return usage();
    if (print ? i < argc : i + 1 >= argc) return usage();

    char *exec_root;
    char *data_dir;
    int status = directory(exec_argument, &exec_root);
    if (!status) status = directory(data_argument, &data_dir);
    if (status) return status;

    /*
     * The resolved path is what gets executed. A later swap of one of its components cannot
     * escape the sandbox: Landlock checks the file execve actually opens.
     */
    char **command = NULL;
    char *program = NULL;
    if (!print) {
        command = argv + i + 1;
        program = realpath(command[0], NULL);
        if (!program) return fail(EXIT_EXEC, "cannot resolve the program", errno);
        if (!inside(exec_root, program)) return fail(EXIT_SETUP, "program is outside the exec root", 0);
    }

    long abi = landlock_abi();
    if (abi < 3) return fail(EXIT_LANDLOCK, "landlock_unavailable", abi < 0 ? errno : 0);
    struct arc_ruleset_attr attr = handled_for(abi);
    if (print) return apply_rules(-1, exec_root, data_dir, attr.handled_access_fs);

    if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) < 0) return fail(EXIT_SETUP, "cannot set no_new_privs", errno);
    /* Older kernels reject a larger attribute than they know. */
    size_t size = abi >= 6 ? sizeof(attr) : sizeof(uint64_t) * (abi >= 4 ? 2 : 1);
    int ruleset = (int)syscall(ARC_SYS_LANDLOCK_CREATE_RULESET, &attr, size, 0);
    if (ruleset < 0) return fail(EXIT_SETUP, "cannot create a Landlock ruleset", errno);
    status = apply_rules(ruleset, exec_root, data_dir, attr.handled_access_fs);
    if (status) return status;
    if (syscall(ARC_SYS_LANDLOCK_RESTRICT_SELF, ruleset, 0) < 0)
        return fail(EXIT_SETUP, "cannot apply the Landlock ruleset", errno);
    close(ruleset); /* Every other descriptor opened here is already closed; inherited ones stay. */
    if (install_seccomp()) return fail(EXIT_SECCOMP, "seccomp_unavailable", errno);
    execve(program, command, environ);
    return fail(EXIT_EXEC, "execve failed", errno);
}
