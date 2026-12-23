#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <stdio.h>
#include <winternl.h>
#include <winioctl.h>
#include <aclapi.h>
#include <sddl.h>
#include <bcrypt.h>
#include <node_api.h>
#include <uv.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define ARRAY_LENGTH(a) (sizeof(a) / sizeof((a)[0]))

/* Some SDK headers hide FileNormalizedNameInfo for the configured NTDDI target.
 * Keep its Win32 ABI value separate from the NtSetInformationFile classes below. */
static const FILE_INFO_BY_HANDLE_CLASS normalized_name_info = (FILE_INFO_BY_HANDLE_CLASS)24;

/* NT file flags and information classes omitted from the user-mode headers. */
enum {
  nt_directory = 0x01, nt_sync = 0x20, nt_reparse = 0x00200000,
  nt_open = 1, nt_create = 2, nt_open_if = 3,
  nt_disposition_ex = 64, nt_rename_ex = 65,
  arc_is_directory = 0x20000001,
  share_all = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
  directory_access = FILE_LIST_DIRECTORY | FILE_TRAVERSE | FILE_READ_ATTRIBUTES,
  security_read = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION
};
#define WINDOWS_EPOCH INT64_C(116444736000000000)

typedef NTSTATUS (NTAPI *NtCreate)(PHANDLE, ACCESS_MASK, POBJECT_ATTRIBUTES,
    PIO_STATUS_BLOCK, PLARGE_INTEGER, ULONG, ULONG, ULONG, ULONG, PVOID, ULONG);
typedef NTSTATUS (NTAPI *NtSet)(HANDLE, PIO_STATUS_BLOCK, PVOID, ULONG, FILE_INFORMATION_CLASS);
typedef ULONG (NTAPI *NtToDos)(NTSTATUS);

typedef struct {
  DWORD flags;
  HANDLE root;
  ULONG name_bytes;
  WCHAR name[256];
} RenameInfo;

typedef union {
  BYTE bytes[MAXIMUM_REPARSE_DATA_BUFFER_SIZE];
  struct {
    DWORD tag;
    WORD data_bytes;
    WORD reserved;
    WORD substitute_offset;
    WORD substitute_bytes;
    WORD print_offset;
    WORD print_bytes;
    union {
      WCHAR mount_path[1];
      struct { ULONG flags; WCHAR path[1]; } symlink;
    } value;
  } fields;
} ReparseData;

static FARPROC nt_function(const char *name) {
  return GetProcAddress(GetModuleHandleW(L"ntdll.dll"), name);
}

static DWORD nt_error(NTSTATUS status) {
  if (status >= 0) return ERROR_SUCCESS;
  if ((ULONG)status == 0xC0000035UL) return ERROR_ALREADY_EXISTS;
  if ((ULONG)status == 0xC0000101UL) return ERROR_DIR_NOT_EMPTY;
  if ((ULONG)status == 0xC0000121UL) return ERROR_PRIVILEGE_NOT_HELD;
  FARPROC address = nt_function("RtlNtStatusToDosError");
  NtToDos convert;
  memcpy(&convert, &address, sizeof(convert));
  return convert ? convert(status) : ERROR_GEN_FAILURE;
}

static napi_value fail(napi_env env, DWORD error, const char *message) {
  const char *code = "ERR_SAFE_FS";
  switch (error) {
    case ERROR_FILE_NOT_FOUND: case ERROR_PATH_NOT_FOUND: code = "ENOENT"; break;
    case ERROR_ALREADY_EXISTS: case ERROR_FILE_EXISTS: code = "EEXIST"; break;
    case ERROR_ACCESS_DENIED: case ERROR_WRITE_PROTECT: code = "EACCES"; break;
    case ERROR_PRIVILEGE_NOT_HELD: case ERROR_INVALID_OWNER: code = "EPERM"; break;
    case ERROR_CANT_ACCESS_FILE: code = "ELOOP"; break;
    case ERROR_DIRECTORY: code = "ENOTDIR"; break;
    case arc_is_directory: code = "EISDIR"; break;
    case ERROR_INVALID_PARAMETER: case ERROR_INVALID_NAME: case ERROR_FILENAME_EXCED_RANGE:
    case ERROR_NOT_A_REPARSE_POINT: code = "EINVAL"; break;
    case ERROR_INVALID_HANDLE: code = "EBADF"; break;
    case ERROR_DISK_FULL: case ERROR_HANDLE_DISK_FULL: code = "ENOSPC"; break;
    case ERROR_NOT_SAME_DEVICE: code = "EXDEV"; break;
    case ERROR_DIR_NOT_EMPTY: code = "ENOTEMPTY"; break;
    case ERROR_IO_DEVICE: case ERROR_CRC: code = "EIO"; break;
    case ERROR_SHARING_VIOLATION: case ERROR_LOCK_VIOLATION: code = "EBUSY"; break;
  }
  napi_throw_error(env, code, error == ERROR_INVALID_NAME ? "Unsafe destination component" : message);
  return NULL;
}

static BOOL args(napi_env env, napi_callback_info info, size_t capacity, size_t minimum,
                 napi_value *values, void **data) {
  size_t count = capacity;
  if (napi_get_cb_info(env, info, &count, values, NULL, data) == napi_ok && count >= minimum) return TRUE;
  napi_throw_type_error(env, NULL, "Invalid native filesystem arguments");
  return FALSE;
}

static int32_t integer(napi_env env, napi_value value) {
  int32_t result = -1;
  napi_get_value_int32(env, value, &result);
  return result;
}

static napi_value number(napi_env env, int32_t value) {
  napi_value result;
  napi_create_int32(env, value, &result);
  return result;
}

static WCHAR *text(napi_env env, napi_value value) {
  size_t length;
  if (napi_get_value_string_utf16(env, value, NULL, 0, &length) != napi_ok) {
    napi_throw_type_error(env, NULL, "Expected string");
    return NULL;
  }
  if (length >= 32768) {
    fail(env, ERROR_FILENAME_EXCED_RANGE, "Path exceeds Windows NT length");
    return NULL;
  }
  WCHAR *result = malloc((length + 1) * sizeof(*result));
  if (!result) {
    fail(env, ERROR_OUTOFMEMORY, "Allocate path");
    return NULL;
  }
  if (napi_get_value_string_utf16(env, value, (char16_t *)result, length + 1, NULL) != napi_ok ||
      wcslen(result) != length) {
    free(result);
    fail(env, ERROR_INVALID_NAME, "Invalid path");
    return NULL;
  }
  return result;
}

static BOOL safe_component(const WCHAR *name) {
  size_t length = wcslen(name);
  if (!length || length > 255 || name[length - 1] == L'.' || name[length - 1] == L' ') return FALSE;
  for (size_t i = 0; i < length; i++) {
    if (name[i] < 32 || wcschr(L"<>:\"/\\|?*", name[i])) return FALSE;
  }
  const WCHAR *dot = wcschr(name, L'.');
  int stem = dot ? (int)(dot - name) : (int)length;
  const WCHAR *reserved[] = {L"CON", L"PRN", L"AUX", L"NUL"};
  if (stem == 3) {
    for (size_t i = 0; i < ARRAY_LENGTH(reserved); i++) {
      if (CompareStringOrdinal(name, 3, reserved[i], 3, TRUE) == CSTR_EQUAL) return FALSE;
    }
  }
  return !(stem == 4 && name[3] >= L'1' && name[3] <= L'9' &&
      (CompareStringOrdinal(name, 3, L"COM", 3, TRUE) == CSTR_EQUAL ||
       CompareStringOrdinal(name, 3, L"LPT", 3, TRUE) == CSTR_EQUAL));
}

static WCHAR *component(napi_env env, napi_value value) {
  WCHAR *name = text(env, value);
  if (name && !safe_component(name)) {
    free(name);
    fail(env, ERROR_INVALID_NAME, "Invalid name");
    return NULL;
  }
  return name;
}

static HANDLE descriptor(napi_env env, napi_value value) {
  int fd = integer(env, value);
  return fd < 0 ? INVALID_HANDLE_VALUE : uv_get_osfhandle(fd);
}

static DWORD dispose(HANDLE file);
static DWORD close_failed_open(HANDLE handle, BOOL created, DWORD error);

static napi_value take_descriptor(napi_env env, HANDLE handle, BOOL created) {
  int fd = uv_open_osfhandle(handle);
  if (fd < 0) {
    DWORD error = close_failed_open(handle, created, ERROR_INVALID_HANDLE);
    return fail(env, error, "Convert Windows handle to Node descriptor");
  }
  return number(env, fd);
}

static DWORD relative_open_with_security(HANDLE parent, const WCHAR *name, ACCESS_MASK access,
                                         ULONG disposition, ULONG options, HANDLE *result,
                                         BOOL *created, PSECURITY_DESCRIPTOR security) {
  if (parent == INVALID_HANDLE_VALUE) return ERROR_INVALID_HANDLE;
  FARPROC address = nt_function("NtCreateFile");
  NtCreate create;
  memcpy(&create, &address, sizeof(create));
  if (!create) return ERROR_PROC_NOT_FOUND;
  USHORT bytes = (USHORT)(wcslen(name) * sizeof(WCHAR));
  UNICODE_STRING filename = {bytes, bytes, (PWSTR)name};
  OBJECT_ATTRIBUTES attributes = {0};
  attributes.Length = (ULONG)sizeof(attributes);
  attributes.RootDirectory = parent;
  attributes.ObjectName = &filename;
  attributes.Attributes = OBJ_CASE_INSENSITIVE;
  attributes.SecurityDescriptor = security;
  IO_STATUS_BLOCK io = {0};
  DWORD error = nt_error(create(result, access | SYNCHRONIZE, &attributes, &io, NULL,
      FILE_ATTRIBUTE_NORMAL, share_all, disposition, options | nt_reparse | nt_sync, NULL, 0));
  if (error == ERROR_SUCCESS && created) *created = io.Information == 2; /* FILE_CREATED */
  return error;
}

static DWORD relative_open(HANDLE parent, const WCHAR *name, ACCESS_MASK access,
                           ULONG disposition, ULONG options, HANDLE *result, BOOL *created) {
  return relative_open_with_security(parent, name, access, disposition, options, result, created, NULL);
}

static DWORD close_failed_open(HANDLE handle, BOOL created, DWORD error) {
  if (created) {
    /* Reopen the same object by handle, without requesting DELETE on existing opens. */
    HANDLE deletable;
    if (relative_open(handle, L"", DELETE, nt_open, 0, &deletable, NULL) == ERROR_SUCCESS) {
      dispose(deletable);
      CloseHandle(deletable);
    }
  }
  CloseHandle(handle);
  return error;
}

static DWORD verify_name(HANDLE handle, const WCHAR *name) {
  struct { DWORD bytes; WCHAR path[32768]; } info;
  if (!GetFileInformationByHandleEx(handle, normalized_name_info, &info, (DWORD)sizeof(info))) {
    return GetLastError();
  }
  size_t length = info.bytes / sizeof(WCHAR);
  if (length >= ARRAY_LENGTH(info.path)) return ERROR_FILENAME_EXCED_RANGE;
  info.path[length] = L'\0';
  const WCHAR *last = wcsrchr(info.path, L'\\');
  return CompareStringOrdinal(last ? last + 1 : info.path, -1, name, -1, TRUE) == CSTR_EQUAL
      ? ERROR_SUCCESS : ERROR_INVALID_NAME;
}

static DWORD open_named(HANDLE parent, const WCHAR *name, ACCESS_MASK access,
                        ULONG disposition, ULONG options, HANDLE *result, BOOL *created) {
  DWORD error = relative_open(parent, name, access, disposition, options, result, created);
  if (error == ERROR_SUCCESS) {
    error = verify_name(*result, name);
    if (error != ERROR_SUCCESS) CloseHandle(*result);
  }
  return error;
}

static DWORD tag_info(HANDLE handle, FILE_ATTRIBUTE_TAG_INFO *info) {
  return GetFileInformationByHandleEx(handle, FileAttributeTagInfo, info, (DWORD)sizeof(*info))
      ? ERROR_SUCCESS : GetLastError();
}

static const char *link_kind(const FILE_ATTRIBUTE_TAG_INFO *info) {
  if (!(info->FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return NULL;
  if (info->ReparseTag == IO_REPARSE_TAG_MOUNT_POINT) return "junction";
  if (info->ReparseTag == IO_REPARSE_TAG_SYMLINK) {
    return info->FileAttributes & FILE_ATTRIBUTE_DIRECTORY ? "dir" : "file";
  }
  return NULL;
}

static DWORD check_open_type(HANDLE handle, BOOL directory) {
  FILE_ATTRIBUTE_TAG_INFO info;
  DWORD error = tag_info(handle, &info);
  if (error != ERROR_SUCCESS) return error;
  if (info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) return ERROR_CANT_ACCESS_FILE;
  return (!!(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) == !!directory)
      ? ERROR_SUCCESS : ERROR_INVALID_PARAMETER;
}

typedef struct {
  SECURITY_DESCRIPTOR descriptor;
  TOKEN_USER *user;
  PACL acl;
} PrivateSecurity;

static DWORD build_private_security(BOOL directory, PrivateSecurity *security);
static void free_private_security(PrivateSecurity *security);

static DWORD apply_mode(HANDLE handle, int mode) {
  if (mode & 0200) return ERROR_SUCCESS;
  HANDLE writable;
  DWORD error = relative_open(handle, L"", FILE_WRITE_ATTRIBUTES, nt_open, 0, &writable, NULL);
  if (error != ERROR_SUCCESS) return error;
  FILE_BASIC_INFO info = {0};
  info.FileAttributes = FILE_ATTRIBUTE_READONLY;
  if (!SetFileInformationByHandle(writable, FileBasicInfo, &info, (DWORD)sizeof(info))) error = GetLastError();
  CloseHandle(writable);
  return error;
}

static DWORD open_child(HANDLE parent, const WCHAR *name, BOOL directory, ACCESS_MASK access,
                        ULONG disposition, ULONG options, int mode, BOOL truncate,
                        HANDLE *result, BOOL *created) {
  PrivateSecurity security = {0};
  PSECURITY_DESCRIPTOR object_security = NULL;
  DWORD error = ERROR_SUCCESS;
  *created = FALSE;
  if (disposition != nt_open && (mode & 0077) == 0) {
    error = build_private_security(directory, &security);
    if (error == ERROR_SUCCESS) object_security = &security.descriptor;
  }
  if (error == ERROR_SUCCESS) {
    error = relative_open_with_security(parent, name, access, disposition, options, result, created,
        object_security);
  }
  free_private_security(&security);
  if (error != ERROR_SUCCESS) return error;
  error = verify_name(*result, name);
  if (error == ERROR_SUCCESS) error = check_open_type(*result, directory);
  if (error == ERROR_SUCCESS && truncate && !*created && !SetEndOfFile(*result)) error = GetLastError();
  if (error == ERROR_SUCCESS && *created) error = apply_mode(*result, mode);
  if (error != ERROR_SUCCESS) error = close_failed_open(*result, *created, error);
  return error;
}

static BOOL drive_path(const WCHAR *path) {
  return ((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z')) &&
      path[1] == L':' && (path[2] == L'\\' || path[2] == L'/');
}

static size_t normalize_root_path(WCHAR *path) {
  if (!drive_path(path)) return 0;
  path[2] = L'\\';
  WCHAR *out = path + 3;
  WCHAR *part = out;
  for (;;) {
    part += wcsspn(part, L"\\/");
    if (!*part) break;
    size_t length = wcscspn(part, L"\\/");
    WCHAR delimiter = part[length];
    part[length] = L'\0';
    BOOL safe = safe_component(part);
    part[length] = delimiter;
    if (!safe) return 0;
    if (out != path + 3) *out++ = L'\\';
    memmove(out, part, length * sizeof(*out));
    out += length;
    part += length;
  }
  *out = L'\0';
  return (size_t)(out - path);
}

static DWORD expand_path_prefix(const WCHAR *path, size_t prefix_length, WCHAR **expanded) {
  // Use the extended Win32 namespace for the query so MAX_PATH does not limit the walk.
  const WCHAR namespace_prefix[] = L"\\\\?\\";
  const size_t namespace_length = ARRAY_LENGTH(namespace_prefix) - 1;
  WCHAR *query = malloc((namespace_length + prefix_length + 1) * sizeof(*query));
  if (!query) return ERROR_OUTOFMEMORY;
  memcpy(query, namespace_prefix, namespace_length * sizeof(*query));
  for (size_t i = 0; i < prefix_length; i++) {
    query[namespace_length + i] = path[i] == L'/' ? L'\\' : path[i];
  }
  query[namespace_length + prefix_length] = L'\0';

  DWORD capacity = GetLongPathNameW(query, NULL, 0);
  DWORD error = capacity ? ERROR_SUCCESS : GetLastError();
  WCHAR *result = NULL;
  if (capacity) {
    size_t suffix_length = wcslen(path + prefix_length);
    result = malloc(((size_t)capacity + suffix_length) * sizeof(*result));
    if (!result) {
      error = ERROR_OUTOFMEMORY;
    } else {
      DWORD length = GetLongPathNameW(query, result, capacity);
      if (!length) error = GetLastError();
      else if (length >= capacity) error = ERROR_INSUFFICIENT_BUFFER;
      else if ((size_t)length < namespace_length ||
               wmemcmp(result, namespace_prefix, namespace_length) != 0) error = ERROR_INVALID_NAME;
      else {
        size_t long_length = (size_t)length - namespace_length;
        memmove(result, result + namespace_length, long_length * sizeof(*result));
        memcpy(result + long_length, path + prefix_length, (suffix_length + 1) * sizeof(*result));
        *expanded = result;
      }
    }
  }
  if (error != ERROR_SUCCESS) free(result);
  free(query);
  return error;
}

static DWORD walk(WCHAR *path, BOOL directory, ACCESS_MASK access, ULONG disposition,
                  int mode, BOOL truncate, HANDLE *result, BOOL *created) {
  if (!drive_path(path)) return ERROR_INVALID_NAME;
  for (WCHAR *p = path; *p; p++) if (*p == L'/') *p = L'\\';
  WCHAR root[] = {path[0], L':', L'\\', L'\0'};
  HANDLE parent = CreateFileW(root, directory_access, share_all, NULL, OPEN_EXISTING,
      FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  if (parent == INVALID_HANDLE_VALUE) return GetLastError();
  DWORD error = check_open_type(parent, TRUE);
  WCHAR *cursor = path + 3;
  while (*cursor == L'\\') cursor++;
  if (error == ERROR_SUCCESS && !directory && !*cursor) error = arc_is_directory;
  while (error == ERROR_SUCCESS && *cursor) {
    if (*cursor == L'\\') { cursor++; continue; }
    WCHAR *next = wcschr(cursor, L'\\');
    if (next) {
      *next++ = L'\0';
      while (*next == L'\\') next++;
    }
    if (!safe_component(cursor)) { error = ERROR_INVALID_NAME; break; }
    BOOL terminal = !next || !*next;
    HANDLE child;
    error = open_child(parent, cursor, terminal ? directory : TRUE,
        terminal ? access : directory_access, terminal ? disposition : nt_open,
        0, mode, terminal && truncate, &child, created);
    if (error != ERROR_SUCCESS) break;
    CloseHandle(parent);
    parent = child;
    if (terminal) break;
    cursor = next;
  }
  if (error == ERROR_SUCCESS) *result = parent;
  else CloseHandle(parent);
  return error;
}

static napi_value open_path(napi_env env, napi_callback_info info, BOOL directory) {
  napi_value a[3] = {0};
  if (!args(env, info, ARRAY_LENGTH(a), directory ? 1 : 2, a, NULL)) return NULL;
  WCHAR *path = text(env, a[0]);
  if (!path) return NULL;
  int flags = directory ? 0 : integer(env, a[1]);
  int mode = a[2] ? integer(env, a[2]) : 0666;
  ACCESS_MASK access = directory ? directory_access : GENERIC_READ;
  if (!directory && (flags & UV_FS_O_WRONLY)) access = GENERIC_WRITE | FILE_READ_ATTRIBUTES;
  if (!directory && (flags & UV_FS_O_RDWR)) access = GENERIC_READ | GENERIC_WRITE;
  if ((flags & (UV_FS_O_APPEND | UV_FS_O_TRUNC)) && !(flags & (UV_FS_O_WRONLY | UV_FS_O_RDWR))) {
    free(path);
    return fail(env, ERROR_INVALID_PARAMETER, "Append and truncate require writable access");
  }
  if (flags & UV_FS_O_APPEND) {
    access = (access & ~(ACCESS_MASK)GENERIC_WRITE) | FILE_APPEND_DATA | FILE_WRITE_ATTRIBUTES;
    if (flags & UV_FS_O_TRUNC) access |= FILE_WRITE_DATA;
  }
  ULONG disposition = nt_open;
  if (flags & UV_FS_O_CREAT) {
    disposition = flags & UV_FS_O_EXCL ? nt_create : nt_open_if;
  }
  {
    size_t length = normalize_root_path(path);
    if (!directory && length == 3) {
      free(path);
      return fail(env, arc_is_directory, "Open Windows path");
    }
    size_t prefix_length = length;
    if (!directory && length) {
      const WCHAR *separator = wcsrchr(path, L'\\');
      prefix_length = separator == path + 2 ? 3 : (size_t)(separator - path);
    }
    WCHAR *expanded = NULL;
    DWORD error = length ? expand_path_prefix(path, prefix_length, &expanded) : ERROR_INVALID_NAME;
    free(path);
    if (error != ERROR_SUCCESS) return fail(env, error, "Expand Windows root path");
    path = expanded;
  }
  HANDLE handle = INVALID_HANDLE_VALUE;
  BOOL created = FALSE;
  DWORD error = walk(path, directory, access, disposition, mode, !!(flags & UV_FS_O_TRUNC),
      &handle, &created);
  free(path);
  return error == ERROR_SUCCESS ? take_descriptor(env, handle, created) : fail(env, error, "Open Windows path");
}

static napi_value open_root(napi_env env, napi_callback_info info) { return open_path(env, info, TRUE); }
static napi_value open_no_follow(napi_env env, napi_callback_info info) { return open_path(env, info, FALSE); }

static napi_value open_at(napi_env env, napi_callback_info info) {
  napi_value a[7];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  WCHAR *name = component(env, a[1]);
  if (!name) return NULL;
  BOOL directory = integer(env, a[2]) != 0;
  BOOL create = integer(env, a[3]) != 0;
  BOOL write = integer(env, a[6]) != 0;
  ACCESS_MASK access = directory ? directory_access : GENERIC_READ;
  if (write && !directory) access |= GENERIC_WRITE;
  ULONG disposition = create ? (integer(env, a[4]) ? nt_create : nt_open_if) : nt_open;
  HANDLE child;
  BOOL created;
  DWORD error = open_child(descriptor(env, a[0]), name, directory, access, disposition, 0,
      integer(env, a[5]), FALSE, &child, &created);
  free(name);
  return error == ERROR_SUCCESS ? take_descriptor(env, child, created) : fail(env, error, "Open Windows component");
}

static DWORD set_native(HANDLE handle, void *value, ULONG bytes, FILE_INFORMATION_CLASS kind) {
  FARPROC address = nt_function("NtSetInformationFile");
  NtSet set;
  memcpy(&set, &address, sizeof(set));
  if (!set) return ERROR_PROC_NOT_FOUND;
  IO_STATUS_BLOCK io = {0};
  return nt_error(set(handle, &io, value, bytes, kind));
}

static DWORD dispose(HANDLE file) {
  DWORD flags = 0x13; /* DELETE | POSIX_SEMANTICS | IGNORE_READONLY_ATTRIBUTE */
  return set_native(file, &flags, (ULONG)sizeof(flags), (FILE_INFORMATION_CLASS)nt_disposition_ex);
}

static napi_value mutate(napi_env env, napi_callback_info info) {
  napi_value a[3] = {0};
  void *data = NULL;
  if (!args(env, info, ARRAY_LENGTH(a), 2, a, &data)) return NULL;
  WCHAR *name = component(env, a[1]);
  if (!name) return NULL;
  intptr_t operation = (intptr_t)data;
  if (operation == 0 && !a[2]) { free(name); return fail(env, ERROR_INVALID_PARAMETER, "Expected directory mode"); }
  HANDLE child;
  DWORD error;
  if (operation == 0) {
    BOOL created;
    error = open_child(descriptor(env, a[0]), name, TRUE, directory_access,
        nt_create, nt_directory, integer(env, a[2]), FALSE, &child, &created);
  } else {
    error = open_named(descriptor(env, a[0]), name, DELETE | FILE_READ_ATTRIBUTES,
        nt_open, 0, &child, NULL);
  }
  free(name);
  if (error == ERROR_SUCCESS) {
    if (operation != 0) {
      FILE_ATTRIBUTE_TAG_INFO tag;
      error = tag_info(child, &tag);
      if (error == ERROR_SUCCESS) {
        BOOL real_directory = (tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) &&
            !(tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT);
        if (operation == 1 && real_directory) error = arc_is_directory;
        else if (operation == 2 && !real_directory) error = ERROR_DIRECTORY;
        else error = dispose(child);
      }
    }
    CloseHandle(child);
  }
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Mutate Windows component");
}

static napi_value rename_at(napi_env env, napi_callback_info info) {
  napi_value a[4];
  void *data = NULL;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, &data)) return NULL;
  WCHAR *source = component(env, a[1]);
  if (!source) return NULL;
  WCHAR *destination = component(env, a[3]);
  if (!destination) { free(source); return NULL; }
  RenameInfo rename_info = {0};
  rename_info.flags = data ? 0x02 : 0x43;
  rename_info.root = descriptor(env, a[2]);
  rename_info.name_bytes = (ULONG)(wcslen(destination) * sizeof(WCHAR));
  memcpy(rename_info.name, destination, rename_info.name_bytes);
  free(destination);
  HANDLE child = INVALID_HANDLE_VALUE;
  DWORD error = rename_info.root == INVALID_HANDLE_VALUE ? ERROR_INVALID_HANDLE :
      open_named(descriptor(env, a[0]), source, DELETE | FILE_READ_ATTRIBUTES, nt_open, 0, &child, NULL);
  free(source);
  if (error == ERROR_SUCCESS) {
    ULONG bytes = (ULONG)offsetof(RenameInfo, name) + rename_info.name_bytes;
    if (bytes < sizeof(FILE_RENAME_INFO)) bytes = (ULONG)sizeof(FILE_RENAME_INFO);
    error = set_native(child, &rename_info, bytes, (FILE_INFORMATION_CLASS)nt_rename_ex);
    CloseHandle(child);
  }
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Rename Windows component");
}

static napi_value set_times(napi_env env, napi_callback_info info) {
  napi_value a[3];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  FILETIME times[2];
  for (size_t i = 0; i < ARRAY_LENGTH(times); i++) {
    int64_t ns;
    bool lossless;
    if (napi_get_value_bigint_int64(env, a[i + 1], &ns, &lossless) != napi_ok || !lossless) {
      napi_throw_type_error(env, NULL, "Timestamp must be a signed 64-bit BigInt in nanoseconds");
      return NULL;
    }
    uint64_t ticks = (uint64_t)(ns / 100 + WINDOWS_EPOCH);
    times[i].dwLowDateTime = (DWORD)ticks;
    times[i].dwHighDateTime = (DWORD)(ticks >> 32);
  }
  HANDLE writable;
  DWORD error = relative_open(descriptor(env, a[0]), L"", FILE_WRITE_ATTRIBUTES, nt_open, 0, &writable, NULL);
  if (error == ERROR_SUCCESS) {
    if (!SetFileTime(writable, NULL, &times[0], &times[1])) error = GetLastError();
    CloseHandle(writable);
  }
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Set Windows file times");
}

static napi_value sync_fd(napi_env env, napi_callback_info info) {
  napi_value a[1];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  HANDLE handle = descriptor(env, a[0]);
  if (handle == INVALID_HANDLE_VALUE) return fail(env, ERROR_INVALID_HANDLE, "Flush Windows descriptor");
  if (FlushFileBuffers(handle)) return number(env, 0);
  DWORD error = GetLastError();
  if (error == ERROR_ACCESS_DENIED) {
    HANDLE writable;
    error = relative_open(handle, L"", GENERIC_WRITE, nt_open, 0, &writable, NULL);
    if (error == ERROR_SUCCESS) {
      if (!FlushFileBuffers(writable)) error = GetLastError();
      CloseHandle(writable);
    }
  }
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Flush Windows descriptor");
}

static napi_value wide_value(napi_env env, const WCHAR *value, size_t length) {
  napi_value result;
  napi_create_string_utf16(env, (const char16_t *)value, length, &result);
  return result;
}

static napi_value long_path(napi_env env, napi_callback_info info) {
  napi_value a[1];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  WCHAR *path = text(env, a[0]);
  if (!path) return NULL;
  if (!drive_path(path)) {
    free(path);
    return fail(env, ERROR_INVALID_NAME, "Expand Windows path");
  }

  size_t length = wcslen(path);
  while (length >= 3) {
    WCHAR *expanded = NULL;
    DWORD error = expand_path_prefix(path, length, &expanded);
    if (error == ERROR_SUCCESS) {
      napi_value result = wide_value(env, expanded, wcslen(expanded));
      free(expanded);
      free(path);
      return result;
    }
    if (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND &&
        error != ERROR_INVALID_DRIVE && error != ERROR_DIRECTORY) {
      free(path);
      return fail(env, error, "Expand Windows path");
    }
    if (length == 3) break;
    while (length > 3 && path[length - 1] != L'\\' && path[length - 1] != L'/') length--;
    if (length > 3) length--;
  }
  free(path);
  return a[0];
}

static napi_value read_dir(napi_env env, napi_callback_info info) {
  napi_value a[1], result;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  HANDLE handle = descriptor(env, a[0]);
  union { FILE_ID_BOTH_DIR_INFO alignment; BYTE bytes[32768]; } buffer;
  FILE_INFO_BY_HANDLE_CLASS query = FileIdBothDirectoryRestartInfo;
  napi_create_array(env, &result);
  uint32_t index = 0;
  for (;;) {
    if (!GetFileInformationByHandleEx(handle, query, buffer.bytes, (DWORD)sizeof(buffer))) {
      DWORD error = GetLastError();
      return error == ERROR_NO_MORE_FILES ? result : fail(env, error, "Read Windows directory");
    }
    ULONG offset = 0;
    for (;;) {
      const FILE_ID_BOTH_DIR_INFO *entry = (const FILE_ID_BOTH_DIR_INFO *)(buffer.bytes + offset);
      size_t length = entry->FileNameLength / sizeof(WCHAR);
      if (!((length == 1 && entry->FileName[0] == L'.') ||
            (length == 2 && entry->FileName[0] == L'.' && entry->FileName[1] == L'.'))) {
        napi_set_element(env, result, index++, wide_value(env, entry->FileName, length));
      }
      if (!entry->NextEntryOffset) break;
      offset += entry->NextEntryOffset;
    }
    query = FileIdBothDirectoryInfo;
  }
}

static DWORD get_link(HANDLE handle, ReparseData *data, const WCHAR **target, size_t *length,
                      const char **kind) {
  FILE_ATTRIBUTE_TAG_INFO tag;
  DWORD error = tag_info(handle, &tag);
  if (error != ERROR_SUCCESS) return error;
  *kind = link_kind(&tag);
  if (!*kind) return ERROR_NOT_A_REPARSE_POINT;
  DWORD received;
  if (!DeviceIoControl(handle, FSCTL_GET_REPARSE_POINT, NULL, 0, data->bytes,
                       (DWORD)sizeof(data->bytes), &received, NULL)) return GetLastError();
  if (received < 8 || data->fields.tag != tag.ReparseTag) return ERROR_INVALID_DATA;
  size_t start = tag.ReparseTag == IO_REPARSE_TAG_SYMLINK
      ? offsetof(ReparseData, fields.value.symlink.path) : offsetof(ReparseData, fields.value.mount_path);
  if (received < start) return ERROR_INVALID_DATA;
  WORD bytes = data->fields.print_bytes;
  WORD offset = data->fields.print_offset;
  if (!bytes) {
    bytes = data->fields.substitute_bytes;
    offset = data->fields.substitute_offset;
  }
  if (((bytes | offset) & 1U) != 0 || start + offset + bytes > received) return ERROR_INVALID_DATA;
  *target = (const WCHAR *)(data->bytes + start + offset);
  *length = bytes / sizeof(WCHAR);
  if (!data->fields.print_bytes && *length >= 4 && wcsncmp(*target, L"\\??\\", 4) == 0) {
    *target += 4;
    *length -= 4;
  }
  return ERROR_SUCCESS;
}

static napi_value read_link(napi_env env, napi_callback_info info) {
  napi_value a[2], result, kind_value;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  WCHAR *name = component(env, a[1]);
  if (!name) return NULL;
  HANDLE child;
  DWORD error = open_named(descriptor(env, a[0]), name, FILE_READ_ATTRIBUTES, nt_open, 0, &child, NULL);
  free(name);
  if (error != ERROR_SUCCESS) return fail(env, error, "Open Windows link");
  ReparseData buffer;
  const WCHAR *target;
  size_t length;
  const char *kind;
  error = get_link(child, &buffer, &target, &length, &kind);
  CloseHandle(child);
  if (error != ERROR_SUCCESS) return fail(env, error, "Read Windows link");
  napi_create_object(env, &result);
  napi_set_named_property(env, result, "target", wide_value(env, target, length));
  napi_create_string_utf8(env, kind, NAPI_AUTO_LENGTH, &kind_value);
  napi_set_named_property(env, result, "kind", kind_value);
  return result;
}

static DWORD make_junction(HANDLE parent, const WCHAR *name, WCHAR *target) {
  if (!drive_path(target)) return ERROR_INVALID_NAME;
  for (WCHAR *p = target; *p; p++) if (*p == L'/') *p = L'\\';
  for (WCHAR *part = target + 3; *part;) {
    WCHAR *next = wcschr(part, L'\\');
    if (next) *next = L'\0';
    BOOL safe = safe_component(part);
    if (next) *next = L'\\';
    if (!safe) return ERROR_INVALID_NAME;
    if (!next) break;
    part = next + 1;
  }
  ReparseData buffer = {0};
  size_t bytes = wcslen(target) * sizeof(WCHAR);
  size_t start = offsetof(ReparseData, fields.value.mount_path);
  size_t total = start + 8 + bytes + sizeof(WCHAR) + bytes + sizeof(WCHAR);
  if (total > sizeof(buffer)) return ERROR_FILENAME_EXCED_RANGE;
  buffer.fields.tag = IO_REPARSE_TAG_MOUNT_POINT;
  buffer.fields.data_bytes = (WORD)(total - 8);
  buffer.fields.substitute_bytes = (WORD)(8 + bytes);
  buffer.fields.print_offset = (WORD)(buffer.fields.substitute_bytes + sizeof(WCHAR));
  buffer.fields.print_bytes = (WORD)bytes;
  memcpy(buffer.bytes + start, L"\\??\\", 8);
  memcpy(buffer.bytes + start + 8, target, bytes);
  memcpy(buffer.bytes + start + buffer.fields.print_offset, target, bytes);
  HANDLE child;
  DWORD error = open_named(parent, name, GENERIC_WRITE | DELETE, nt_create, nt_directory, &child, NULL);
  if (error == ERROR_SUCCESS) {
    DWORD received;
    if (!DeviceIoControl(child, FSCTL_SET_REPARSE_POINT, buffer.bytes, (DWORD)total,
                         NULL, 0, &received, NULL)) {
      error = GetLastError();
      DWORD cleanup = dispose(child);
      if (cleanup != ERROR_SUCCESS) error = cleanup;
    }
    CloseHandle(child);
  }
  return error;
}

static DWORD file_id(HANDLE handle, FILE_ID_INFO *identity) {
  return GetFileInformationByHandleEx(handle, FileIdInfo, identity, (DWORD)sizeof(*identity))
      ? ERROR_SUCCESS : GetLastError();
}

static BOOL same_id(const FILE_ID_INFO *first, const FILE_ID_INFO *second) {
  return first->VolumeSerialNumber == second->VolumeSerialNumber &&
      memcmp(first->FileId.Identifier, second->FileId.Identifier, sizeof(first->FileId.Identifier)) == 0;
}

static BOOL same_target(const WCHAR *actual, size_t length, const WCHAR *target) {
  if (wcslen(target) != length) return FALSE;
  for (size_t i = 0; i < length; i++) {
    WCHAR a = actual[i] == L'/' ? L'\\' : actual[i];
    WCHAR b = target[i] == L'/' ? L'\\' : target[i];
    if (a != b) return FALSE;
  }
  return TRUE;
}

static DWORD make_symlink(HANDLE parent, const WCHAR *name, const WCHAR *target, BOOL directory) {
  FILE_ID_INFO before, after;
  DWORD error = file_id(parent, &before);
  if (error != ERROR_SUCCESS) return error;
  WCHAR path[32768];
  DWORD length = GetFinalPathNameByHandleW(parent, path, (DWORD)ARRAY_LENGTH(path), FILE_NAME_NORMALIZED);
  if (!length) return GetLastError();
  size_t name_length = wcslen(name);
  if (length + 1 + name_length >= ARRAY_LENGTH(path)) return ERROR_FILENAME_EXCED_RANGE;
  if (path[length - 1] != L'\\') path[length++] = L'\\';
  memcpy(path + length, name, (name_length + 1) * sizeof(WCHAR));
  if (!CreateSymbolicLinkW(path, target, 2U | (directory ? 1U : 0U))) return GetLastError();

  HANDLE child;
  error = open_named(parent, name, FILE_READ_ATTRIBUTES | DELETE, nt_open, 0, &child, NULL);
  if (error != ERROR_SUCCESS) return error;
  ReparseData buffer;
  const WCHAR *actual = NULL;
  const char *kind = NULL;
  size_t actual_length = 0;
  error = file_id(parent, &after);
  if (error == ERROR_SUCCESS) error = get_link(child, &buffer, &actual, &actual_length, &kind);
  if (error == ERROR_SUCCESS &&
      (!same_id(&before, &after) || strcmp(kind, directory ? "dir" : "file") != 0 ||
       !same_target(actual, actual_length, target))) {
    error = ERROR_INVALID_NAME;
  }
  if (error != ERROR_SUCCESS) {
    DWORD cleanup = dispose(child);
    if (cleanup != ERROR_SUCCESS) error = cleanup;
  }
  CloseHandle(child);
  return error;
}

static napi_value symlink_at(napi_env env, napi_callback_info info) {
  napi_value a[4] = {0};
  if (!args(env, info, ARRAY_LENGTH(a), 3, a, NULL)) return NULL;
  WCHAR *name = component(env, a[1]);
  if (!name) return NULL;
  WCHAR *target = text(env, a[2]);
  WCHAR *kind = target && a[3] ? text(env, a[3]) : NULL;
  if (!target || (a[3] && !kind)) { free(name); free(target); return NULL; }
  HANDLE parent = descriptor(env, a[0]);
  DWORD error;
  if (kind && wcscmp(kind, L"junction") == 0) error = make_junction(parent, name, target);
  else if (!kind || wcscmp(kind, L"file") == 0 || wcscmp(kind, L"dir") == 0) {
    error = make_symlink(parent, name, target, kind && wcscmp(kind, L"dir") == 0);
  } else error = ERROR_INVALID_PARAMETER;
  free(kind);
  free(target);
  free(name);
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Create Windows link");
}

static DWORD process_token_user(HANDLE process, TOKEN_USER **user) {
  HANDLE token = NULL;
  if (!OpenProcessToken(process, TOKEN_QUERY, &token)) return GetLastError();
  DWORD bytes = 0;
  GetTokenInformation(token, TokenUser, NULL, 0, &bytes);
  DWORD error = GetLastError();
  if (error == ERROR_INSUFFICIENT_BUFFER && bytes) {
    *user = malloc(bytes);
    if (!*user) error = ERROR_OUTOFMEMORY;
    else if (GetTokenInformation(token, TokenUser, *user, bytes, &bytes)) error = ERROR_SUCCESS;
    else {
      error = GetLastError();
      free(*user);
      *user = NULL;
    }
  }
  CloseHandle(token);
  return error;
}

static DWORD token_user(TOKEN_USER **user) {
  return process_token_user(GetCurrentProcess(), user);
}

static DWORD read_security(HANDLE handle, SECURITY_INFORMATION fields,
                           PSID *owner, PACL *dacl, PSECURITY_DESCRIPTOR *security) {
  HANDLE readable;
  DWORD error = relative_open(handle, L"", READ_CONTROL, nt_open, 0, &readable, NULL);
  if (error != ERROR_SUCCESS) return error;
  error = GetSecurityInfo(readable, SE_FILE_OBJECT, fields, owner, NULL, dacl, NULL, security);
  CloseHandle(readable);
  return error;
}

static DWORD write_security(HANDLE handle, PSID owner, PACL dacl, BOOL protect, BOOL exact) {
  PSECURITY_DESCRIPTOR current = NULL;
  PSID current_owner = NULL;
  DWORD error = read_security(handle, OWNER_SECURITY_INFORMATION, &current_owner, NULL, &current);
  if (error != ERROR_SUCCESS) return error == ERROR_ACCESS_DENIED ? ERROR_PRIVILEGE_NOT_HELD : error;
  BOOL change_owner = !current_owner || !owner || !EqualSid(current_owner, owner);
  LocalFree(current);

  ACCESS_MASK access = WRITE_DAC | READ_CONTROL;
  SECURITY_INFORMATION fields = DACL_SECURITY_INFORMATION |
      (protect ? PROTECTED_DACL_SECURITY_INFORMATION : UNPROTECTED_DACL_SECURITY_INFORMATION);
  if (change_owner) {
    access |= WRITE_OWNER;
    fields |= OWNER_SECURITY_INFORMATION;
  }
  HANDLE writable;
  error = relative_open(handle, L"", access, nt_open, 0, &writable, NULL);
  if (error != ERROR_SUCCESS) return error == ERROR_ACCESS_DENIED ? ERROR_PRIVILEGE_NOT_HELD : error;
  if (!exact) {
    /* Propagates the DACL to existing children, which narrowing a directory needs. */
    error = SetSecurityInfo(writable, SE_FILE_OBJECT, fields,
        change_owner ? owner : NULL, NULL, dacl, NULL);
  } else {
    /* SetSecurityInfo recomputes inherited ACEs from the parent, which can add access
     * the source never had, so a copy stores the DACL as given. */
    SECURITY_DESCRIPTOR stored;
    if (!InitializeSecurityDescriptor(&stored, SECURITY_DESCRIPTOR_REVISION) ||
        !SetSecurityDescriptorDacl(&stored, TRUE, dacl, FALSE) ||
        (change_owner && !SetSecurityDescriptorOwner(&stored, owner, FALSE)) ||
        (protect && !SetSecurityDescriptorControl(&stored, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) ||
        !SetKernelObjectSecurity(writable, fields, &stored)) error = GetLastError();
  }
  CloseHandle(writable);
  return error == ERROR_ACCESS_DENIED ? ERROR_PRIVILEGE_NOT_HELD : error;
}

static DWORD descriptor_digest(PSECURITY_DESCRIPTOR security, char hash[65]) {
  // Auto-inheritance records propagation history, not the effective ACL.
  if (!SetSecurityDescriptorControl(security, SE_DACL_AUTO_INHERITED, 0)) return GetLastError();
  PWSTR sddl = NULL;
  if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(
      security, SDDL_REVISION_1, security_read, &sddl, NULL)) return GetLastError();
  BYTE digest[32];
  NTSTATUS status = BCryptHash(BCRYPT_SHA256_ALG_HANDLE, NULL, 0, (PUCHAR)sddl,
      (ULONG)(wcslen(sddl) * sizeof(WCHAR)), digest, (ULONG)sizeof(digest));
  LocalFree(sddl);
  if (status < 0) return nt_error(status);
  const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < sizeof(digest); i++) {
    hash[i * 2] = digits[digest[i] >> 4];
    hash[i * 2 + 1] = digits[digest[i] & 15];
  }
  hash[64] = '\0';
  return ERROR_SUCCESS;
}

static DWORD security_digest(HANDLE handle, char hash[65]) {
  PSECURITY_DESCRIPTOR security = NULL;
  DWORD error = read_security(handle, security_read, NULL, NULL, &security);
  if (error != ERROR_SUCCESS) return error;
  error = descriptor_digest(security, hash);
  LocalFree(security);
  return error;
}

static napi_value acl_digest(napi_env env, napi_callback_info info) {
  napi_value a[1], result;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  char hash[65];
  DWORD error = security_digest(descriptor(env, a[0]), hash);
  if (error != ERROR_SUCCESS) return fail(env, error, "Read Windows ACL digest");
  napi_create_string_utf8(env, hash, 64, &result);
  return result;
}

static DWORD build_private_security(BOOL directory, PrivateSecurity *security) {
  DWORD error = token_user(&security->user);
  if (error != ERROR_SUCCESS) return error;
  BYTE system_sid[SECURITY_MAX_SID_SIZE];
  DWORD size = (DWORD)sizeof(system_sid);
  if (!CreateWellKnownSid(WinLocalSystemSid, NULL, system_sid, &size)) return GetLastError();
  PSID sid[] = {security->user->User.Sid, system_sid};
  EXPLICIT_ACCESSW entries[2] = {0};
  for (size_t i = 0; i < ARRAY_LENGTH(entries); i++) {
    entries[i].grfAccessPermissions = FILE_ALL_ACCESS;
    entries[i].grfAccessMode = SET_ACCESS;
    entries[i].grfInheritance = directory ? SUB_CONTAINERS_AND_OBJECTS_INHERIT : NO_INHERITANCE;
    BuildTrusteeWithSidW(&entries[i].Trustee, sid[i]);
  }
  error = SetEntriesInAclW((ULONG)ARRAY_LENGTH(entries), entries, NULL, &security->acl);
  if (error != ERROR_SUCCESS) return error;
  if (!InitializeSecurityDescriptor(&security->descriptor, SECURITY_DESCRIPTOR_REVISION) ||
      !SetSecurityDescriptorOwner(&security->descriptor, security->user->User.Sid, FALSE) ||
      !SetSecurityDescriptorDacl(&security->descriptor, TRUE, security->acl, FALSE) ||
      !SetSecurityDescriptorControl(&security->descriptor, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) {
    return GetLastError();
  }
  return ERROR_SUCCESS;
}

static void free_private_security(PrivateSecurity *security) {
  if (security->acl) LocalFree(security->acl);
  free(security->user);
}

static DWORD private_security(HANDLE handle) {
  FILE_ATTRIBUTE_TAG_INFO info;
  DWORD error = tag_info(handle, &info);
  if (error != ERROR_SUCCESS) return error;
  PrivateSecurity security = {0};
  error = build_private_security(!!(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY), &security);
  if (error == ERROR_SUCCESS) error = write_security(handle, security.user->User.Sid, security.acl, TRUE, FALSE);
  free_private_security(&security);
  return error;
}

static napi_value set_private(napi_env env, napi_callback_info info) {
  napi_value a[1];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  DWORD error = private_security(descriptor(env, a[0]));
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Set private Windows security");
}

/* Compares with the descriptor itself: SDDL built in JS would miss aliases such as LA. */
static DWORD matches_private_security(HANDLE handle, BOOL *matches) {
  FILE_ATTRIBUTE_TAG_INFO info;
  DWORD error = tag_info(handle, &info);
  if (error != ERROR_SUCCESS) return error;
  char expected[65], actual[65];
  PrivateSecurity security = {0};
  error = build_private_security(!!(info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY), &security);
  if (error == ERROR_SUCCESS) error = descriptor_digest(&security.descriptor, expected);
  free_private_security(&security);
  if (error == ERROR_SUCCESS) error = security_digest(handle, actual);
  if (error == ERROR_SUCCESS) *matches = strcmp(expected, actual) == 0;
  return error;
}

static napi_value is_private(napi_env env, napi_callback_info info) {
  napi_value a[1], result = NULL;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  BOOL matches = FALSE;
  DWORD error = matches_private_security(descriptor(env, a[0]), &matches);
  if (error != ERROR_SUCCESS) return fail(env, error, "Check private Windows security");
  napi_get_boolean(env, matches != FALSE, &result);
  return result;
}

static napi_value copy_security(napi_env env, napi_callback_info info) {
  napi_value a[2];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  PSECURITY_DESCRIPTOR security = NULL;
  PSID owner = NULL;
  PACL dacl = NULL;
  DWORD error = read_security(descriptor(env, a[0]), security_read, &owner, &dacl, &security);
  if (error == ERROR_SUCCESS) {
    SECURITY_DESCRIPTOR_CONTROL control;
    DWORD revision;
    if (!GetSecurityDescriptorControl(security, &control, &revision)) error = GetLastError();
    else error = write_security(descriptor(env, a[1]), owner, dacl, !!(control & SE_DACL_PROTECTED), TRUE);
  }
  if (security) LocalFree(security);
  return error == ERROR_SUCCESS ? number(env, 0) : fail(env, error, "Copy Windows security");
}

static napi_value owner_is_current_user(napi_env env, napi_callback_info info) {
  napi_value a[1], result = NULL;
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  TOKEN_USER *user = NULL;
  DWORD error = token_user(&user);
  if (error != ERROR_SUCCESS) return fail(env, error, "Read TokenUser");
  PSECURITY_DESCRIPTOR security = NULL;
  PSID owner = NULL;
  error = read_security(descriptor(env, a[0]), OWNER_SECURITY_INFORMATION, &owner, NULL, &security);
  if (error == ERROR_SUCCESS) napi_get_boolean(env, owner && EqualSid(owner, user->User.Sid), &result);
  if (security) LocalFree(security);
  free(user);
  return error == ERROR_SUCCESS ? result : fail(env, error, "Read Windows owner");
}

static napi_value current_user_sid(napi_env env, napi_callback_info info) {
  (void)info;
  TOKEN_USER *user = NULL;
  DWORD error = token_user(&user);
  if (error != ERROR_SUCCESS) return fail(env, error, "Read TokenUser");
  PWSTR value = NULL;
  if (!ConvertSidToStringSidW(user->User.Sid, &value)) error = GetLastError();
  free(user);
  if (error != ERROR_SUCCESS) return fail(env, error, "Convert TokenUser SID");
  napi_value result = wide_value(env, value, wcslen(value));
  LocalFree(value);
  return result;
}

static int64_t time_ns(LARGE_INTEGER time) {
  if (time.QuadPart < WINDOWS_EPOCH + INT64_MIN / 100) return INT64_MIN;
  if (time.QuadPart > WINDOWS_EPOCH + INT64_MAX / 100) return INT64_MAX;
  return (time.QuadPart - WINDOWS_EPOCH) * 100;
}

static void bigint_field(napi_env env, napi_value result, const char *key, int64_t value) {
  napi_value v;
  napi_create_bigint_int64(env, value, &v);
  napi_set_named_property(env, result, key, v);
}

static napi_value stat_object(napi_env env, HANDLE handle) {
  FILE_ID_INFO id;
  FILE_BASIC_INFO basic = {0};
  FILE_STANDARD_INFO standard = {0};
  FILE_ATTRIBUTE_TAG_INFO tag;
  DWORD error = file_id(handle, &id);
  if (error == ERROR_SUCCESS &&
      (!GetFileInformationByHandleEx(handle, FileBasicInfo, &basic, (DWORD)sizeof(basic)) ||
       !GetFileInformationByHandleEx(handle, FileStandardInfo, &standard, (DWORD)sizeof(standard)))) {
    error = GetLastError();
  }
  if (error == ERROR_SUCCESS) error = tag_info(handle, &tag);
  char hash[65];
  if (error == ERROR_SUCCESS) error = security_digest(handle, hash);
  if (error != ERROR_SUCCESS) return fail(env, error, "Stat Windows descriptor");
  const char *kind = link_kind(&tag);
  BOOL directory = !!(tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY);
  int64_t type = kind ? 0120000 : directory ? 0040000 : 0100000;
  if (!kind && (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) type = 0;
  int64_t mode = type | (directory ? 0777 : (tag.FileAttributes & FILE_ATTRIBUTE_READONLY) ? 0444 : 0666);
  napi_value result, value;
  napi_create_object(env, &result);
  napi_create_bigint_uint64(env, id.VolumeSerialNumber, &value);
  napi_set_named_property(env, result, "dev", value);
  uint64_t words[2];
  memcpy(words, id.FileId.Identifier, sizeof(words));
  napi_create_bigint_words(env, 0, ARRAY_LENGTH(words), words, &value);
  napi_set_named_property(env, result, "ino", value);
  bigint_field(env, result, "mode", mode);
  bigint_field(env, result, "nlink", standard.NumberOfLinks);
  bigint_field(env, result, "uid", 0);
  bigint_field(env, result, "gid", 0);
  bigint_field(env, result, "size", standard.EndOfFile.QuadPart);
  bigint_field(env, result, "atimeNs", time_ns(basic.LastAccessTime));
  bigint_field(env, result, "mtimeNs", time_ns(basic.LastWriteTime));
  bigint_field(env, result, "ctimeNs", time_ns(basic.ChangeTime));
  bigint_field(env, result, "birthtimeNs", time_ns(basic.CreationTime));
  bigint_field(env, result, "atimeMs", time_ns(basic.LastAccessTime) / 1000000);
  napi_create_string_utf8(env, hash, 64, &value);
  napi_set_named_property(env, result, "aclDigest", value);
  if (kind) napi_create_string_utf8(env, kind, NAPI_AUTO_LENGTH, &value);
  else napi_get_null(env, &value);
  napi_set_named_property(env, result, "linkKind", value);
  return result;
}

static napi_value stat_fd(napi_env env, napi_callback_info info) {
  napi_value a[1];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  return stat_object(env, descriptor(env, a[0]));
}

static napi_value stat_at(napi_env env, napi_callback_info info) {
  napi_value a[2];
  if (!args(env, info, ARRAY_LENGTH(a), ARRAY_LENGTH(a), a, NULL)) return NULL;
  WCHAR *name = component(env, a[1]);
  if (!name) return NULL;
  HANDLE child;
  DWORD error = open_named(descriptor(env, a[0]), name, FILE_READ_ATTRIBUTES, nt_open, 0, &child, NULL);
  free(name);
  if (error != ERROR_SUCCESS) return fail(env, error, "Open Windows entry for lstat");
  napi_value result = stat_object(env, child);
  CloseHandle(child);
  return result;
}

static napi_value process_sid(napi_env env, HANDLE process, PSID own_sid) {
  napi_value result = NULL;
  napi_get_null(env, &result);
  TOKEN_USER *user = NULL;
  LPWSTR sid = NULL;
  if (own_sid && process_token_user(process, &user) == ERROR_SUCCESS && user &&
      EqualSid(user->User.Sid, own_sid) && ConvertSidToStringSidW(user->User.Sid, &sid)) {
    napi_create_string_utf16(env, (const char16_t *)sid, NAPI_AUTO_LENGTH, &result);
    LocalFree(sid);
  }
  free(user);
  return result;
}

static napi_value process_table(napi_env env, napi_callback_info info) {
  (void)info;
  HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot == INVALID_HANDLE_VALUE) return fail(env, GetLastError(), "Snapshot processes");
  TOKEN_USER *own_user = NULL;
  token_user(&own_user);
  napi_value result = NULL;
  napi_create_array(env, &result);
  PROCESSENTRY32W entry = {0};
  entry.dwSize = sizeof(entry);
  uint32_t index = 0;
  for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
    napi_value row = NULL, pid = NULL, ppid = NULL, start = NULL, owner = NULL;
    napi_get_null(env, &start);
    owner = start;
    FILETIME created = {0}, exited = {0}, kernel = {0}, user = {0};
    if (process && GetProcessTimes(process, &created, &exited, &kernel, &user)) {
      uint64_t ticks = ((uint64_t)created.dwHighDateTime << 32) | created.dwLowDateTime;
      char start_time[21];
      snprintf(start_time, sizeof(start_time), "%llu", (unsigned long long)ticks);
      napi_create_string_utf8(env, start_time, NAPI_AUTO_LENGTH, &start);
      owner = process_sid(env, process, own_user ? own_user->User.Sid : NULL);
    }
    if (process) CloseHandle(process);
    napi_create_object(env, &row);
    napi_create_uint32(env, entry.th32ProcessID, &pid);
    napi_create_uint32(env, entry.th32ParentProcessID, &ppid);
    napi_set_named_property(env, row, "pid", pid);
    napi_set_named_property(env, row, "ppid", ppid);
    napi_set_named_property(env, row, "startTime", start);
    napi_set_named_property(env, row, "ownerSid", owner);
    napi_set_element(env, result, index++, row);
  }
  DWORD error = GetLastError();
  free(own_user);
  CloseHandle(snapshot);
  return error == ERROR_NO_MORE_FILES ? result : fail(env, error, "Enumerate processes");
}

typedef struct {
  HANDLE handle; /* NULL after jobClose */
} Job;

static void close_job(Job *job) {
  if (job->handle) CloseHandle(job->handle);
  job->handle = NULL;
}

static void finalize_job(napi_env env, void *data, void *hint) {
  (void)env;
  (void)hint;
  close_job(data);
  free(data);
}

static napi_value job_open(napi_env env, napi_callback_info info) {
  napi_value values[1];
  if (!args(env, info, 1, 1, values, NULL)) return NULL;
  WCHAR *name = text(env, values[0]);
  if (!name) return NULL;
  HANDLE job = OpenJobObjectW(JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE, FALSE, name);
  DWORD error = job ? ERROR_SUCCESS : GetLastError();
  free(name);
  if (!job) return fail(env, error, "Open Job");
  Job *wrapper = malloc(sizeof(*wrapper));
  if (!wrapper) {
    CloseHandle(job);
    return fail(env, ERROR_OUTOFMEMORY, "Allocate Job handle");
  }
  wrapper->handle = job;
  napi_value result = NULL;
  if (napi_create_external(env, wrapper, finalize_job, NULL, &result) != napi_ok) {
    CloseHandle(job);
    free(wrapper);
    return fail(env, ERROR_GEN_FAILURE, "Wrap Job handle");
  }
  return result;
}

static Job *job_wrapper(napi_env env, napi_value value) {
  void *job = NULL;
  if (napi_get_value_external(env, value, &job) != napi_ok || !job) {
    napi_throw_type_error(env, NULL, "Expected a Job handle");
    return NULL;
  }
  return job;
}

static HANDLE job_handle(napi_env env, napi_value value) {
  Job *job = job_wrapper(env, value);
  if (!job) return NULL;
  if (!job->handle) napi_throw_type_error(env, NULL, "Job handle is closed");
  return job->handle;
}

static napi_value job_close(napi_env env, napi_callback_info info) {
  napi_value values[1];
  if (!args(env, info, 1, 1, values, NULL)) return NULL;
  Job *job = job_wrapper(env, values[0]);
  if (!job) return NULL;
  close_job(job);
  return number(env, 0);
}

static napi_value job_terminate(napi_env env, napi_callback_info info) {
  napi_value values[2] = {NULL};
  if (!args(env, info, 2, 1, values, NULL)) return NULL;
  HANDLE job = job_handle(env, values[0]);
  if (!job) return NULL;
  uint32_t exit_code = 1;
  if (values[1]) {
    napi_valuetype type = napi_undefined;
    if (napi_typeof(env, values[1], &type) != napi_ok ||
        (type != napi_undefined && napi_get_value_uint32(env, values[1], &exit_code) != napi_ok)) {
      napi_throw_type_error(env, NULL, "Expected a Job exit code");
      return NULL;
    }
  }
  if (!TerminateJobObject(job, exit_code)) return fail(env, GetLastError(), "Terminate Job");
  return number(env, 0);
}

static napi_value job_process_ids(napi_env env, napi_callback_info info) {
  napi_value values[1];
  if (!args(env, info, 1, 1, values, NULL)) return NULL;
  HANDLE job = job_handle(env, values[0]);
  if (!job) return NULL;
  const size_t offset = offsetof(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList);
  DWORD capacity = 16;
  for (;;) {
    DWORD bytes = (DWORD)(offset + capacity * sizeof(ULONG_PTR));
    JOBOBJECT_BASIC_PROCESS_ID_LIST *list = malloc(bytes);
    if (!list) return fail(env, ERROR_OUTOFMEMORY, "Allocate Job process list");
    if (QueryInformationJobObject(job, JobObjectBasicProcessIdList, list, bytes, NULL)) {
      napi_value result = NULL;
      napi_create_array_with_length(env, list->NumberOfProcessIdsInList, &result);
      for (DWORD i = 0; i < list->NumberOfProcessIdsInList; ++i) {
        napi_value pid = NULL;
        napi_create_uint32(env, (uint32_t)list->ProcessIdList[i], &pid);
        napi_set_element(env, result, i, pid);
      }
      free(list);
      return result;
    }
    DWORD error = GetLastError();
    free(list);
    if (error != ERROR_MORE_DATA || capacity > (MAXDWORD - offset) / sizeof(ULONG_PTR) / 2) {
      return fail(env, error, "Query Job processes");
    }
    capacity *= 2;
  }
}

static napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor functions[] = {
    {"openRoot", NULL, open_root, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"longPath", NULL, long_path, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"openAt", NULL, open_at, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"mkdir", NULL, mutate, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"unlink", NULL, mutate, NULL, NULL, NULL, napi_default_jsproperty, (void *)(intptr_t)1},
    {"rmdir", NULL, mutate, NULL, NULL, NULL, napi_default_jsproperty, (void *)(intptr_t)2},
    {"rename", NULL, rename_at, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"renameExclusive", NULL, rename_at, NULL, NULL, NULL, napi_default_jsproperty, (void *)(intptr_t)1},
    {"setTimes", NULL, set_times, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"symlink", NULL, symlink_at, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"readlink", NULL, read_link, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"readDir", NULL, read_dir, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"lstat", NULL, stat_at, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"fstat", NULL, stat_fd, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"sync", NULL, sync_fd, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"setPrivate", NULL, set_private, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"isPrivate", NULL, is_private, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"aclDigest", NULL, acl_digest, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"ownerIsCurrentUser", NULL, owner_is_current_user, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"currentUserSid", NULL, current_user_sid, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"copySecurity", NULL, copy_security, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"processTable", NULL, process_table, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"jobOpen", NULL, job_open, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"jobTerminate", NULL, job_terminate, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"jobProcessIds", NULL, job_process_ids, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"jobClose", NULL, job_close, NULL, NULL, NULL, napi_default_jsproperty, NULL},
    {"openNoFollowFd", NULL, open_no_follow, NULL, NULL, NULL, napi_default_jsproperty, NULL}
  };
  if (napi_define_properties(env, exports, ARRAY_LENGTH(functions), functions) != napi_ok) return NULL;
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
