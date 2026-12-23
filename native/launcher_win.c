#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <stdlib.h>
#include <wchar.h>

enum {
  exit_conflict = 0xA4C0,
  exit_usage = 0xA4C1,
  exit_spawn = 0xA4C2,
  exit_job = 0xA4C3,
  command_capacity = 32767
};

static BOOL append(WCHAR **next, const WCHAR *end, WCHAR character, size_t count) {
  if (count > (size_t)(end - *next)) return FALSE;
  while (count-- > 0) *(*next)++ = character;
  return TRUE;
}

static BOOL quote_arg(WCHAR **next, const WCHAR *end, const WCHAR *arg) {
  if (!append(next, end, L'"', 1)) return FALSE;
  for (;;) {
    size_t slashes = 0;
    while (*arg == L'\\') {
      ++slashes;
      ++arg;
    }
    // A literal quote needs an escape. Before the closing quote, double
    // trailing backslashes so they cannot escape that closing quote.
    size_t count = *arg == L'"' ? slashes * 2 + 1 : *arg ? slashes : slashes * 2;
    if (!append(next, end, L'\\', count)) return FALSE;
    if (!*arg) break;
    if (!append(next, end, *arg++, 1)) return FALSE;
  }
  return append(next, end, L'"', 1);
}

static BOOL build_command(WCHAR *command, int argc, WCHAR **argv) {
  WCHAR *next = command;
  const WCHAR *end = command + command_capacity - 1;
  for (int i = 0; i < argc; ++i) {
    if (i && !append(&next, end, L' ', 1)) return FALSE;
    if (!quote_arg(&next, end, argv[i])) return FALSE;
  }
  *next = L'\0';
  return TRUE;
}

static BOOL spawn_suspended(const WCHAR *file, WCHAR *command, BOOL no_window,
                            PROCESS_INFORMATION *child) {
  STARTUPINFOEXW startup = {0};
  const DWORD ids[] = {STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE};
  HANDLE handles[3] = {NULL};
  DWORD count = 0;
  SIZE_T bytes = 0;
  BOOL initialized = FALSE;
  BOOL created = FALSE;
  DWORD flags = CREATE_SUSPENDED | (no_window ? CREATE_NO_WINDOW : 0);
  startup.StartupInfo.cb = sizeof(STARTUPINFOW);

  // Duplicate only standard handles, and let the explicit handle list
  // control inheritance. The Job handle is never included.
  HANDLE *slots[] = {&startup.StartupInfo.hStdInput, &startup.StartupInfo.hStdOutput,
                     &startup.StartupInfo.hStdError};
  for (size_t i = 0; i < ARRAYSIZE(ids); ++i) {
    HANDLE source = GetStdHandle(ids[i]);
    if (!source || source == INVALID_HANDLE_VALUE) continue;
    HANDLE current = GetCurrentProcess();
    if (!DuplicateHandle(current, source, current, &handles[count], 0, TRUE,
                         DUPLICATE_SAME_ACCESS)) goto cleanup;
    *slots[i] = handles[count++];
  }
  if (count) {
    SECURITY_ATTRIBUTES security = {sizeof(security), NULL, TRUE};
    for (size_t i = 0; i < ARRAYSIZE(slots); ++i) {
      if (*slots[i]) continue;
      HANDLE handle = CreateFileW(L"NUL", i == 0 ? GENERIC_READ : GENERIC_WRITE,
          FILE_SHARE_READ | FILE_SHARE_WRITE, &security, OPEN_EXISTING, 0, NULL);
      if (handle == INVALID_HANDLE_VALUE) goto cleanup;
      *slots[i] = handles[count++] = handle;
    }
    InitializeProcThreadAttributeList(NULL, 1, 0, &bytes);
    if (!bytes) goto cleanup;
    startup.lpAttributeList = malloc(bytes);
    if (!startup.lpAttributeList ||
        !InitializeProcThreadAttributeList(startup.lpAttributeList, 1, 0, &bytes)) goto cleanup;
    initialized = TRUE;
    if (!UpdateProcThreadAttribute(startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                  handles, count * sizeof(*handles), NULL, NULL)) goto cleanup;
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    flags |= EXTENDED_STARTUPINFO_PRESENT;
  }
  created = CreateProcessW(file, command, NULL, NULL, count != 0, flags,
                          NULL, NULL, &startup.StartupInfo, child);

cleanup:
  if (initialized) DeleteProcThreadAttributeList(startup.lpAttributeList);
  free(startup.lpAttributeList);
  while (count) CloseHandle(handles[--count]);
  return created;
}

// A Run value holds at most 260 characters, so a launcher started without
// arguments reads them from launcher.args beside its own executable.
static WCHAR **read_arguments(int *argc) {
  static const WCHAR leaf[] = L"launcher.args";
  // CommandLineToArgvW reads its first token as a program name, by other rules.
  static const WCHAR program[] = L"arc-launcher ";
  const size_t prefix = ARRAYSIZE(program) - 1;
  // Room for one character more than the limit, so a longer file fills it.
  const DWORD capacity = (DWORD)(command_capacity * sizeof(WCHAR));
  WCHAR **argv = NULL;
  HANDLE file = INVALID_HANDLE_VALUE;
  BY_HANDLE_FILE_INFORMATION information;
  WCHAR *slash = NULL;
  DWORD length = 0;
  DWORD total = 0;
  DWORD read = 0;
  size_t count = 0;
  WCHAR *path = malloc(command_capacity * sizeof(*path));
  WCHAR *text = malloc((prefix + command_capacity) * sizeof(*text));
  if (!path || !text) goto cleanup;

  length = GetModuleFileNameW(NULL, path, command_capacity);
  if (!length || length >= (DWORD)command_capacity) goto cleanup;
  slash = wcsrchr(path, L'\\');
  if (!slash || (size_t)(slash + 1 - path) > command_capacity - ARRAYSIZE(leaf)) goto cleanup;
  wmemcpy(slash + 1, leaf, ARRAYSIZE(leaf));

  // Delete sharing lets a writer replace the file while it is being read.
  file = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                     NULL, OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (file == INVALID_HANDLE_VALUE || !GetFileInformationByHandle(file, &information) ||
      (information.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY))) goto cleanup;
  do {
    if (!ReadFile(file, (BYTE *)(text + prefix) + total, capacity - total, &read, NULL)) goto cleanup;
    total += read;
  } while (read && total < capacity);
  if (!total || total == capacity || total % sizeof(WCHAR)) goto cleanup;
  count = total / sizeof(WCHAR);
  if (wmemchr(text + prefix, L'\0', count)) goto cleanup;
  text[prefix + count] = L'\0';
  wmemcpy(text, program, prefix);
  argv = CommandLineToArgvW(text, argc);

cleanup:
  if (file != INVALID_HANDLE_VALUE) CloseHandle(file);
  free(path);
  free(text);
  return argv;
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR command, int show) {
  (void)instance;
  (void)previous;
  (void)command;
  (void)show;
  int argc = 0;
  WCHAR **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!argv) return exit_usage;
  if (argc == 1) {
    LocalFree(argv);
    argv = read_arguments(&argc);
    if (!argv) return exit_usage;
  }
  const WCHAR *name = NULL;
  BOOL no_window = FALSE;
  int index = 1;
  DWORD status = exit_usage;
  HANDLE job = NULL;
  WCHAR *child_command = NULL;
  PROCESS_INFORMATION child = {0};
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
  for (; index < argc && wcscmp(argv[index], L"--"); ++index) {
    if (!wcscmp(argv[index], L"--job") && !name && index + 1 < argc) {
      name = argv[++index];
    } else if (!wcscmp(argv[index], L"--no-window") && !no_window) {
      no_window = TRUE;
    } else {
      goto cleanup;
    }
  }
  if (!name || !*name || index + 1 >= argc || !*argv[index + 1]) goto cleanup;
  ++index;

  const WCHAR *extension = wcsrchr(argv[index], L'.');
  if (!extension || (CompareStringOrdinal(extension, -1, L".exe", -1, TRUE) != CSTR_EQUAL &&
                     CompareStringOrdinal(extension, -1, L".com", -1, TRUE) != CSTR_EQUAL)) goto cleanup;

  status = exit_job;
  job = CreateJobObjectW(NULL, name);
  if (!job) goto cleanup;
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    status = exit_conflict;
    goto cleanup;
  }
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) goto cleanup;

  status = exit_spawn;
  child_command = malloc(command_capacity * sizeof(*child_command));
  if (!child_command || !build_command(child_command, argc - index, argv + index) ||
      !spawn_suspended(argv[index], child_command, no_window, &child)) goto cleanup;

  status = exit_job;
  if (!AssignProcessToJobObject(job, child.hProcess) || ResumeThread(child.hThread) == (DWORD)-1) {
    if (TerminateProcess(child.hProcess, exit_job)) WaitForSingleObject(child.hProcess, INFINITE);
    goto cleanup;
  }

  status = exit_spawn;
  if (WaitForSingleObject(child.hProcess, INFINITE) == WAIT_OBJECT_0) {
    DWORD child_exit = 0;
    if (GetExitCodeProcess(child.hProcess, &child_exit)) status = child_exit;
  }
  // Finish any descendants even when another process holds a Job handle.
  TerminateJobObject(job, exit_job);

cleanup:
  if (child.hThread) CloseHandle(child.hThread);
  if (child.hProcess) CloseHandle(child.hProcess);
  if (job) CloseHandle(job);
  free(child_command);
  LocalFree(argv);
  return (int)status;
}
