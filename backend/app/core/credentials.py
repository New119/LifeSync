"""Password hashing (scrypt) and TOTP (RFC 6238) using only the standard library."""

import base64
import hashlib
import hmac
import secrets
import struct
from urllib.parse import quote

PASSWORD_MIN, PASSWORD_MAX = 12, 128
_N, _R, _P, _SALT, _KEY = 2**15, 8, 1, 16, 64
_MAXMEM = 64 * 1024 * 1024
TOTP_STEP, TOTP_DIGITS, TOTP_WINDOW = 30, 6, 1


def password_problem(password: str) -> str | None:
    if not PASSWORD_MIN <= len(password) <= PASSWORD_MAX:
        return f"パスワードは{PASSWORD_MIN}〜{PASSWORD_MAX}文字にしてください。"
    if password.strip() != password:
        return "パスワードの先頭・末尾に空白は使えません。"
    return None


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, maxmem=_MAXMEM, dklen=_KEY)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(_SALT)
    key = _scrypt(password, salt, _N, _R, _P)
    encode = base64.urlsafe_b64encode
    return f"scrypt${_N}${_R}${_P}${encode(salt).decode()}${encode(key).decode()}"


# A real hash of a random password: failed lookups still pay the full scrypt cost.
_DUMMY = hash_password(secrets.token_urlsafe(24))


def verify_password(password: str, stored: str | None) -> bool:
    candidate = stored or _DUMMY
    try:
        scheme, n, r, p, salt, key = candidate.split("$")
        if scheme != "scrypt":
            return False
        expected = base64.urlsafe_b64decode(key)
        actual = _scrypt(password, base64.urlsafe_b64decode(salt), int(n), int(r), int(p))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected) and stored is not None


def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _secret_bytes(secret: str) -> bytes:
    clean = secret.replace(" ", "").upper()
    return base64.b32decode(clean + "=" * (-len(clean) % 8))


def totp_at(secret: str, step: int) -> str:
    digest = hmac.new(_secret_bytes(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**TOTP_DIGITS).zfill(TOTP_DIGITS)


def totp_step(unix_seconds: float) -> int:
    return int(unix_seconds // TOTP_STEP)


def match_totp(secret: str, code: str, unix_seconds: float, last_step: int | None) -> int | None:
    """Return the matched step, or None. Steps at or before last_step cannot be reused."""
    code = code.strip()
    if len(code) != TOTP_DIGITS or not code.isascii() or not code.isdigit():
        return None
    now = totp_step(unix_seconds)
    for step in range(now - TOTP_WINDOW, now + TOTP_WINDOW + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(totp_at(secret, step), code):
            return step
    return None


def otpauth_uri(secret: str, account: str = "local") -> str:
    label = quote(f"LifeSync:{account}")
    return f"otpauth://totp/{label}?secret={secret}&issuer=LifeSync&digits=6&period=30"
