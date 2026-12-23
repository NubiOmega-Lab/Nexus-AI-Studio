"""Windows smoke-test helper: find Tauri window, capture screenshot of its bounds."""
import argparse
import ctypes
import sys
import time
from ctypes import wintypes
from PIL import ImageGrab

user32 = ctypes.windll.user32
user32.SetProcessDPIAware()


def find_window(title_part: str):
    found = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length == 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if title_part.lower() in buf.value.lower():
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            found.append((hwnd, buf.value, (rect.left, rect.top, rect.right, rect.bottom)))
        return True

    user32.EnumWindows(WNDENUMPROC(callback), 0)
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--title', default='NEXUS AI Video Studio')
    parser.add_argument('--output', required=True)
    parser.add_argument('--wait-seconds', type=int, default=30)
    args = parser.parse_args()

    deadline = time.time() + args.wait_seconds
    matches = []
    while time.time() < deadline:
        matches = find_window(args.title)
        if matches:
            break
        time.sleep(1)

    if not matches:
        print(f'ERROR: window containing "{args.title}" not found within {args.wait_seconds}s', file=sys.stderr)
        return 1

    hwnd, title, rect = matches[0]
    # Temporarily minimize occluding OpenCode window so the desktop capture shows
    # the Tauri window itself; restore it immediately after capture.
    occluded = find_window('OpenCode')
    for other, _, _ in occluded:
        if other != hwnd:
            user32.ShowWindow(other, 6)  # SW_MINIMIZE
    user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x0003)  # HWND_TOPMOST | NOSIZE | NOMOVE
    user32.SetForegroundWindow(hwnd)
    time.sleep(1)
    rect = find_window(args.title)[0][2]
    image = ImageGrab.grab(bbox=rect)
    user32.SetWindowPos(hwnd, -2, 0, 0, 0, 0, 0x0003)  # HWND_NOTOPMOST
    for other, _, _ in occluded:
        user32.ShowWindow(other, 9)  # SW_RESTORE
    image.save(args.output)
    print(f'OK title="{title}" rect={rect} size={image.size} output={args.output}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
