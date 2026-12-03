"""수집용 크롬 창 배치 (8분할, 맨 뒤로 보내기). 윈도우 전용, 실패하면 아무것도 안 함"""
import logging
import sys
import time

log = logging.getLogger("collector")
WIN = sys.platform == "win32"

if WIN:
    import ctypes
    from ctypes import wintypes

    _u = ctypes.WinDLL("user32", use_last_error=True)
    _k = ctypes.WinDLL("kernel32", use_last_error=True)
    _EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    _u.EnumWindows.argtypes = [_EnumProc, wintypes.LPARAM]
    _u.IsWindowVisible.argtypes = [wintypes.HWND]
    _u.IsWindow.argtypes = [wintypes.HWND]
    _u.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    _u.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    _u.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
    _u.GetWindow.restype = wintypes.HWND
    _u.GetForegroundWindow.restype = wintypes.HWND
    _u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    _u.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    _u.SystemParametersInfoW.argtypes = [wintypes.UINT, wintypes.UINT, ctypes.c_void_p, wintypes.UINT]
    _u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    _u.GetWindowThreadProcessId.restype = wintypes.DWORD
    _u.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    _u.SetForegroundWindow.argtypes = [wintypes.HWND]
    _k.GetCurrentThreadId.restype = wintypes.DWORD

    _g = ctypes.WinDLL("gdi32", use_last_error=True)
    _u.GetDC.argtypes = [wintypes.HWND]
    _u.GetDC.restype = wintypes.HDC
    _u.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    _g.GetDeviceCaps.argtypes = [wintypes.HDC, ctypes.c_int]

HWND_BOTTOM = 1
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE, SWP_NOOWNERZORDER = 0x0001, 0x0002, 0x0010, 0x0200
# 작업 영역을 4×2칸으로 (세로 모니터면 2×4)
GRID_COLS, GRID_ROWS = 4, 2
# 페이지는 1000×800을 보도록 크롬 배율을 낮춤
PAGE_W, PAGE_H = 1000, 890        # 크롬 위쪽 막대 약 90 포함
SCALE_MIN = 0.5
SPI_GETWORKAREA = 0x0030
GW_OWNER = 4
MARGIN = 8


def _chrome_windows() -> set:
    """보이는 크롬 창 목록"""
    out = set()

    def cb(h, _):
        try:
            if h and _u.IsWindowVisible(h) and not _u.GetWindow(h, GW_OWNER) and _u.GetWindowTextLengthW(h) > 0:
                buf = ctypes.create_unicode_buffer(64)
                _u.GetClassNameW(h, buf, 64)
                if buf.value == "Chrome_WidgetWin_1":
                    out.add(int(h))
        except Exception:
            pass
        return True

    _u.EnumWindows(_EnumProc(cb), 0)
    return out


def _work_area():
    """작업 영역 (작업 표시줄 제외)"""
    r = wintypes.RECT()
    if _u.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(r), 0):
        return r.left, r.top, r.right, r.bottom
    return None


def _phys_ratio() -> float:
    """윈도우 화면 배율"""
    hdc = _u.GetDC(None)
    try:
        desk, horz = _g.GetDeviceCaps(hdc, 118), _g.GetDeviceCaps(hdc, 8)
    finally:
        _u.ReleaseDC(None, hdc)
    return desk / horz if desk > 0 and horz > 0 else 1.0


def grid():
    """8분할 배치 {scale, cells} 또는 None"""
    if not WIN:
        return None
    try:
        wa = _work_area()
        if not wa:
            return None
        ratio = _phys_ratio()
        left, top, right, bottom = (round(v * ratio) for v in wa)
        w, h = right - left, bottom - top
        cols, rows = (GRID_COLS, GRID_ROWS) if w >= h else (GRID_ROWS, GRID_COLS)
        tw, th = w // cols, h // rows
        # 좁으면 배율을 낮춤
        s = round(max(SCALE_MIN, min(ratio, tw / PAGE_W, th / PAGE_H)), 3)
        cells = [(round((left + c * tw) / s), round((top + r * th) / s), int(tw / s), int(th / s))
                 for r in range(rows) for c in range(cols)]
        return {"scale": s, "cells": cells}
    except Exception as e:
        log.debug("화면 나누기 계산 실패: %s", e)
        return None


def corner_args(width: int, height: int) -> list:
    """오른쪽 아래 구석에 띄우는 옵션"""
    if not WIN:
        return []
    try:
        wa = _work_area()
        if not wa:
            return []
        x, y = max(wa[0], wa[2] - width - MARGIN), max(wa[1], wa[3] - height - MARGIN)
        return [f"--window-position={x},{y}"]
    except Exception:
        return []


def snapshot():
    """창 띄우기 직전 상태 (기존 크롬 창, 쓰던 창)"""
    if not WIN:
        return None
    try:
        return _chrome_windows(), int(_u.GetForegroundWindow() or 0)
    except Exception:
        return None


def _give_back_focus(hwnd: int, prev: int):
    """쓰던 창에 포커스 돌려주기"""
    if not prev or prev == hwnd or not _u.IsWindow(prev):
        return
    if int(_u.GetForegroundWindow() or 0) != hwnd:
        return
    me = _k.GetCurrentThreadId()
    fg = _u.GetWindowThreadProcessId(hwnd, None)
    attached = bool(fg and fg != me and _u.AttachThreadInput(me, fg, True))
    try:
        _u.SetForegroundWindow(prev)
    finally:
        if attached:
            _u.AttachThreadInput(me, fg, False)


def _place(hwnd: int, prev: int, move: bool = True):
    """창을 맨 뒤로 (move면 구석으로)"""
    r = wintypes.RECT()
    wa = _work_area() if move else None
    if wa and _u.GetWindowRect(hwnd, ctypes.byref(r)):
        w, h = r.right - r.left, r.bottom - r.top
        x, y = max(wa[0], wa[2] - w - MARGIN), max(wa[1], wa[3] - h - MARGIN)
        _give_back_focus(hwnd, prev)
        _u.SetWindowPos(hwnd, HWND_BOTTOM, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)
    else:
        _give_back_focus(hwnd, prev)
        _u.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, 0x0002 | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER)  # 0x0002 = 위치 그대로


def tuck(snap, wait: float = 3.0, move: bool = True):
    """새로 뜬 크롬 창을 뒤로 보내고 포커스 돌려주기"""
    if not WIN or not snap:
        return
    try:
        old, prev = snap
        new, end = set(), time.time() + wait
        while time.time() < end:
            new = _chrome_windows() - old
            if new:
                break
            time.sleep(0.1)
        for hwnd in new:
            _place(hwnd, prev, move)
        if new:
            # 크롬이 한 번 더 앞으로 나오는 경우 대비
            time.sleep(0.4)
            for hwnd in new:
                if _u.IsWindow(hwnd):
                    _place(hwnd, prev, move)
    except Exception as e:
        log.debug("수집 창을 뒤로 보내지 못했습니다: %s", e)
