"""Windows current-user protection for the optional external provider key."""

import ctypes
import os
import re
import tempfile
from ctypes import wintypes
from pathlib import Path


def _target():
    base = Path(os.environ.get("LOCALAPPDATA", "")) / "AIMI" / "language"
    return Path(os.environ.get("AIMI_CREATOR_HOME") or base) / "provider.dpapi"


def managed():
    return os.name == "nt" and _target().is_absolute() and not os.environ.get("AIMI_DEEPSEEK_KEY_FILE")


def configured():
    external = os.environ.get("AIMI_DEEPSEEK_KEY_FILE")
    if external:
        return Path(external).is_file()
    return managed() and _target().is_file()


class _Blob(ctypes.Structure):
    _fields_ = [("length", wintypes.DWORD), ("value", ctypes.c_void_p)]


def _protect(raw, decrypt=False):
    if not managed():
        raise ValueError("Local key management is unavailable.")
    library = ctypes.WinDLL("crypt32.dll", use_last_error=True)
    convert = library.CryptUnprotectData if decrypt else library.CryptProtectData
    convert.restype = wintypes.BOOL
    convert.argtypes = [
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_Blob),
    ]
    buffer = ctypes.create_string_buffer(raw)
    source = _Blob(len(raw), ctypes.addressof(buffer))
    output = _Blob()
    # UI_FORBIDDEN. No machine-wide access and no unprotected file on disk.
    if not convert(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise ValueError("Unable to access Windows user protection.")
    try:
        return ctypes.string_at(output.value, output.length)
    finally:
        ctypes.memset(output.value, 0, output.length)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(output.value))


def read():
    external = os.environ.get("AIMI_DEEPSEEK_KEY_FILE")
    if external:
        return Path(external).read_text(encoding="utf-8-sig").strip()
    return _protect(_target().read_bytes(), True).decode("ascii")


def change(key: str | None):
    if not managed():
        raise ValueError("The provider is managed outside this application.")
    destination = _target()
    if key is None:
        destination.unlink(missing_ok=True)
        return
    if not re.fullmatch(r"sk-[a-zA-Z0-9_-]{16,160}", key):
        raise ValueError("Check the DeepSeek key format.")
    protected = _protect(key.encode("ascii"))
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        tmp = Path(temp.name)
        try:
            temp.write(protected)
            temp.flush()
            os.fsync(temp.fileno())
            temp.close()
            os.replace(tmp, destination)
        finally:
            temp.close()
            tmp.unlink(missing_ok=True)
