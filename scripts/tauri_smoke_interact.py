"""Win32 smoke interaction for the running Tauri desktop window."""
import ctypes
import sys
import time
from ctypes import wintypes
from capture_window import capture, find_window

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
user32.SetProcessDPIAware()

INPUT_MOUSE, INPUT_KEYBOARD = 0, 1
KEYEVENTF_KEYUP, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP = 0x0002, 0x0002, 0x0004


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [('dx', wintypes.LONG), ('dy', wintypes.LONG), ('mouseData', wintypes.DWORD),
                ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.c_void_p)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
                ('time', wintypes.DWORD), ('dwExtraInfo', ctypes.c_void_p)]


class INPUT_UNION(ctypes.Union):
    _fields_ = [('mi', MOUSEINPUT), ('ki', KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [('type', wintypes.DWORD), ('u', INPUT_UNION)]


def send_input(*inputs):
    arr = (INPUT * len(inputs))(*inputs)
    user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))


def mouse_click(x, y):
    user32.SetCursorPos(x, y)
    time.sleep(0.1)
    down = INPUT(type=INPUT_MOUSE, u=INPUT_UNION(mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTDOWN)))
    up = INPUT(type=INPUT_MOUSE, u=INPUT_UNION(mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTUP)))
    send_input(down, up)


def key_tap(vk):
    down = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(wVk=vk)))
    up = INPUT(type=INPUT_KEYBOARD, u=INPUT_UNION(ki=KEYBDINPUT(wVk=vk, dwFlags=KEYEVENTF_KEYUP)))
    send_input(down, up)


def activate(hwnd):
    fg = user32.GetForegroundWindow()
    cur_tid = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None)
    tgt_tid = user32.GetWindowThreadProcessId(hwnd, None)
    user32.AttachThreadInput(cur_tid, fg_tid, True)
    user32.AttachThreadInput(cur_tid, tgt_tid, True)
    user32.ShowWindow(hwnd, 9)
    user32.SetForegroundWindow(hwnd)
    user32.BringWindowToTop(hwnd)
    user32.AttachThreadInput(cur_tid, tgt_tid, False)
    user32.AttachThreadInput(cur_tid, fg_tid, False)
    time.sleep(0.5)


def main():
    matches = find_window('NEXUS AI Video Studio')
    if not matches:
        print('ERROR: Tauri window not found', file=sys.stderr)
        return 1
    hwnd, title = matches[0]
    activate(hwnd)
    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    left, top = rect.left, rect.top
    print(f'Activated "{title}" at ({left},{top})')

    # Click "Editor" in left sidebar (relative to window including native titlebar).
    mouse_click(left + 80, top + 348)
    time.sleep(1.5)
    capture(hwnd, 'docs/screenshots/tauri-desktop-editor.png')

    # Editor shortcut: 's' splits clip at playhead (revision 12 -> 13).
    key_tap(0x53)  # VK_S
    time.sleep(0.8)
    capture(hwnd, 'docs/screenshots/tauri-desktop-editor-split.png')
    print('Captured Editor and post-split screenshots')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
