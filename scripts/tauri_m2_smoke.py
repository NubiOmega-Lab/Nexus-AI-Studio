"""Milestone 2 Windows desktop smoke: native file picker import -> FFprobe/thumbnail/proxy/waveform."""
import ctypes
import os
import sqlite3
import subprocess
import sys
import time
from ctypes import wintypes
from capture_window import capture, find_window
from tauri_smoke_interact import activate, key_tap, mouse_click, send_input, INPUT, INPUT_UNION, KEYBDINPUT, INPUT_KEYBOARD

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()
EXE = os.path.abspath('src-tauri/target/release/nexus-desktop.exe')
KEYEVENTF_UNICODE = 0x0004
KEYEVENTF_KEYUP = 0x0002


def type_unicode(text):
    for ch in text:
        code = ord(ch)
        down = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(wVk=0, wScan=code, dwFlags=KEYEVENTF_UNICODE)))
        up = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(wVk=0, wScan=code, dwFlags=KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)))
        send_input(down, up)
        time.sleep(0.008)


def wait_window(title_part, seconds=45):
    deadline = time.time() + seconds
    while time.time() < deadline:
        matches = find_window(title_part)
        if matches:
            return matches[0]
        time.sleep(0.4)
    raise RuntimeError(f'window "{title_part}" not found')


def rect_of(hwnd):
    r = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top


def db_status():
    db = os.path.join(os.environ['APPDATA'], 'com.nexus.aivideostudio', 'nexus.db')
    con = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    rows = con.execute('select original_filename, processing_status, error_code, thumbnail_path, proxy_path, waveform_path from assets order by created_at desc').fetchall()
    jobs = con.execute('select stage, state, progress from media_jobs order by created_at desc limit 12').fetchall()
    con.close()
    return rows, jobs


def main():
    fixtures = os.path.join(os.environ.get('TEMP', '.'), 'nexus_m2_fixtures')
    out = subprocess.check_output([sys.executable, 'scripts/make_media_fixtures.py', fixtures], text=True).strip().splitlines()
    mp4, wav, png, corrupt = out
    proc = subprocess.Popen([EXE])
    try:
        hwnd, title = wait_window('NEXUS AI Video Studio')
        activate(hwnd)
        time.sleep(2.5)
        left, top = rect_of(hwnd)
        mouse_click(left + 80, top + 348)  # Editor nav
        time.sleep(1.5)
        capture(hwnd, 'docs/screenshots/tauri-m2-editor-before-import.png')

        mouse_click(left + 355, top + 232)  # Import button in native media bin
        time.sleep(2)
        dialog = find_window('Import media')
        if not dialog:
            capture(hwnd, 'docs/screenshots/tauri-m2-editor-dialog-debug.png')
            raise RuntimeError('Native file picker did not appear')
        dialog_hwnd, dialog_title = dialog[0]
        activate(dialog_hwnd)
        dx, dy = rect_of(dialog_hwnd)
        mouse_click(dx + 430, dy + 463)  # File name field in Windows common dialog
        time.sleep(0.2)
        typed = ' '.join(f'"{p}"' for p in [mp4, wav, png, corrupt])
        type_unicode(typed)
        time.sleep(0.4)
        key_tap(0x0D)  # Enter
        time.sleep(1)

        # Wait for background media jobs to settle.
        deadline = time.time() + 120
        while time.time() < deadline:
            rows, jobs = db_status()
            if rows and all(r[1] in ('completed', 'failed', 'cancelled') for r in rows[:4]):
                break
            time.sleep(1)
        time.sleep(1.5)
        capture(hwnd, 'docs/screenshots/tauri-m2-editor-after-import.png')
        rows, jobs = db_status()
        for row in rows[:4]:
            print('ASSET', row)
        print('JOBS', jobs[:6])
        return 0
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == '__main__':
    raise SystemExit(main())
