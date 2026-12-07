/*
 * payroll-app.exe — لانچر ویندوز برای سامانه حقوق و دستمزد
 *
 * کار این فایل:
 *  ۱. در %LOCALAPPDATA%\LakPayroll یک نسخه از payroll-app.html می‌سازد
 *     (فقط وقتی وجود نداشته باشد یا اندازه‌اش فرق کند)
 *  ۲. آن را با مرورگر پیش‌فرض ویندوز (Edge/Chrome) باز می‌کند
 *
 * کامپایل (cross-از لینوکس، بدون wine):
 *   python -m ziglang cc -target x86_64-windows-gnu -O2 -mwindows \
 *     launcher.c embed.c -o payroll-app.exe -lshell32
 */
#include <windows.h>
#include <shellapi.h>

extern const unsigned char app_html[];
extern const unsigned int app_html_len;

static int write_all(HANDLE h, const unsigned char *p, unsigned int len) {
  while (len > 0) {
    DWORD chunk = len > 0x100000u ? 0x100000u : len;
    DWORD written = 0;
    if (!WriteFile(h, p, chunk, &written, NULL) || written == 0) {
      return 0;
    }
    p += written;
    len -= written;
  }
  return 1;
}

int main(void) {
  wchar_t dir[MAX_PATH];
  DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", dir, MAX_PATH);
  if (n == 0 || n >= MAX_PATH) {
    n = GetEnvironmentVariableW(L"TEMP", dir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
      return 1;
    }
  }
  if (lstrlenW(dir) + 40 >= MAX_PATH) {
    return 1;
  }
  lstrcatW(dir, L"\\LakPayroll");
  CreateDirectoryW(dir, NULL);

  wchar_t path[MAX_PATH];
  lstrcpyW(path, dir);
  lstrcatW(path, L"\\payroll-app.html");

  /* فقط وقتی فایل وجود ندارد یا اندازه فرق دارد بازنویسی کن تا داده‌ها پاک نشود */
  int need_write = 1;
  WIN32_FILE_ATTRIBUTE_DATA fad;
  if (GetFileAttributesExW(path, GetFileExInfoStandard, &fad)) {
    if (fad.nFileSizeHigh == 0 && fad.nFileSizeLow == app_html_len) {
      need_write = 0;
    }
  }
  if (need_write) {
    HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS,
                           FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) {
      MessageBoxW(NULL, L"خطا در ایجاد فایل برنامه.", L"سامانه حقوق و دستمزد",
                  MB_ICONERROR);
      return 1;
    }
    int ok = write_all(h, app_html, app_html_len);
    CloseHandle(h);
    if (!ok) {
      MessageBoxW(NULL, L"خطا در نوشتن فایل برنامه.", L"سامانه حقوق و دستمزد",
                  MB_ICONERROR);
      return 1;
    }
  }

  HINSTANCE res =
      ShellExecuteW(NULL, L"open", path, NULL, dir, SW_SHOWNORMAL);
  if ((INT_PTR)res <= 32) {
    MessageBoxW(NULL, L"خطا در باز کردن برنامه.", L"سامانه حقوق و دستمزد",
                MB_ICONERROR);
    return 1;
  }
  return 0;
}
