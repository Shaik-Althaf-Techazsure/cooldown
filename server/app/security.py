"""Passwords, sign-in tokens, the phone's token, share codes and connect codes."""
import hashlib
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from . import config

CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'  # no 0/O, 1/I/L: read aloud or typed from a phone


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt()).decode()


def check_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode()[:72], hashed.encode())
    except ValueError:
        return False


def web_token(role: str, who: str) -> str:
    """A sign-in to the website. role: doctor, or patient (an app user's account)."""
    exp = datetime.now(timezone.utc) + timedelta(hours=config.JWT_HOURS)
    return jwt.encode({'sub': who, 'role': role, 'exp': exp}, config.JWT_SECRET, algorithm='HS256')


def read_web_token(role: str, token: str) -> str | None:
    try:
        claims = jwt.decode(token, config.JWT_SECRET, algorithms=['HS256'])
    except jwt.PyJWTError:
        return None
    return claims.get('sub') if claims.get('role') == role else None


class Throttle:
    """Slows password guessing: after `most` wrong tries for one name in `minutes`, no more until they pass."""

    def __init__(self, most=8, minutes=10):
        self.most, self.seconds = most, minutes * 60
        self._tries, self._lock = {}, threading.Lock()

    def _recent(self, name):
        return [t for t in self._tries.get(name, []) if time.monotonic() - t < self.seconds]

    def blocked(self, name) -> bool:
        with self._lock:
            return len(self._recent(name)) >= self.most

    def wrong(self, name):
        with self._lock:
            if len(self._tries) > 10_000:
                self._tries = {k: v for k, v in self._tries.items() if self._recent(k)}
            self._tries[name] = self._recent(name) + [time.monotonic()]

    def right(self, name):
        with self._lock:
            self._tries.pop(name, None)


def new_patient_token() -> str:
    return 'pt_' + secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_share_code() -> str:
    return ''.join(secrets.choice(CODE_CHARS) for _ in range(8))


def clean_code(code: str) -> str:
    return ''.join(c for c in code.upper() if c in CODE_CHARS)
