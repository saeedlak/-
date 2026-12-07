#!/usr/bin/env bash
# بازتولید payroll-app.exe (کامپایل cross از لینوکس به ویندوز، بدون wine)
# پیش‌نیاز: pip install ziglang
set -euo pipefail
cd "$(dirname "$0")/.."

# ۱) ساخت نسخه تک‌فایلی HTML برنامه
npm run build:single

# ۲) تبدیل HTML به آرایه بایتی C (تعبیه داخل EXE)
python3 - <<'EOF'
data = open('release/index.html', 'rb').read()
with open('exe_build/embed.c', 'w', encoding='ascii') as f:
    f.write('const unsigned char app_html[] = {\n')
    for i in range(0, len(data), 2048):
        f.write(','.join(str(b) for b in data[i:i+2048]))
        f.write(',\n')
    f.write('};\n')
    f.write('const unsigned int app_html_len = %d;\n' % len(data))
print('embed.c for', len(data), 'bytes')
EOF

# ۳) کامپایل به EXE ویندوز ۶۴ بیتی
python3 -m ziglang cc -target x86_64-windows-gnu -O2 \
  exe_build/launcher.c exe_build/embed.c \
  -o downloads/payroll-app.exe -lshell32 -Wl,--subsystem,windows

echo "OK -> downloads/payroll-app.exe"
