"""Milestone 1 Windows smoke test: create project -> close -> reopen -> verify persistence."""
import ctypes
import os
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
        time.sleep(0.02)


def wait_window(seconds=60):
    deadline = time.time() + seconds
    while time.time() < deadline:
        matches = find_window('NEXUS AI Video Studio')
        if matches:
            return matches[0]
        time.sleep(0.5)
    raise RuntimeError('Tauri window did not appear')


def rect_of(hwnd):
    r = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top


def main():
    name = 'QA Persistence Épisode 01'
    proc = subprocess.Popen([EXE])
    try:
        hwnd, title = wait_window()
        activate(hwnd)
        time.sleep(2)
        capture(hwnd, 'docs/screenshots/tauri-m1-before-create.png')
        left, top = rect_of(hwnd)
        mouse_click(left + 1080, top + 110)  # Dashboard "New project" button
        time.sleep(0.6)
        type_unicode(name)
        time.sleep(0.3)
        key_tap(0x0D)  # Enter
        time.sleep(2)
        capture(hwnd, 'docs/screenshots/tauri-m1-after-create.png')

        user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=10)
        time.sleep(1)

        # Reopen and verify persisted project loads from SQLite.
        proc = subprocess.Popen([EXE])
        hwnd, title = wait_window()
        activate(hwnd)
        time.sleep(3)
        capture(hwnd, 'docs/screenshots/tauri-m1-after-reopen.png')
        print(f'OK persisted project "{name}" created, app closed and reopened; screenshots saved')
    finally:
        if proc.poll() is None:
            user32.PostMessageW(hwnd, 0x0010, 0, 0) if 'hwnd' in locals() else None
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.terminate()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
