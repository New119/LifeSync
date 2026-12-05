"""Outgoing account emails for ACCESS_MODE=public (LS-17 design 3.5).

Only a console sender (local trials) and an in-memory sender (tests) exist. The real sending
service is chosen in LS-18; public mode refuses to start without a usable sender.
"""

import logging
from dataclasses import dataclass, field
from typing import Protocol

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Email:
    to: str
    subject: str
    body: str


class EmailSender(Protocol):
    def send(self, email: Email) -> None: ...


class ConsoleSender:
    """Writes the message to the server log. Accepted only for a loopback PUBLIC_ORIGIN."""

    def send(self, email: Email) -> None:
        logger.warning("email_console to=%s subject=%s\n%s", email.to, email.subject, email.body)


@dataclass
class MemorySender:
    sent: list[Email] = field(default_factory=list)

    def send(self, email: Email) -> None:
        self.sent.append(email)


def verification_email(to: str, origin: str, token: str) -> Email:
    return Email(
        to,
        "【LifeSync】メールアドレスの確認",
        "LifeSyncへの登録ありがとうございます。次のリンクを開いて登録を完了してください"
        f"（24時間有効）。\n\n{origin}/verify-email#token={token}\n\n"
        "心当たりがない場合は、このメールを破棄してください。",
    )


def already_registered_email(to: str, origin: str) -> Email:
    return Email(
        to,
        "【LifeSync】このメールアドレスは登録済みです",
        "このメールアドレスで新規登録の操作がありましたが、既に登録済みです。\n"
        f"ログイン: {origin}/login\n"
        f"パスワードを忘れた場合: {origin}/forgot-password\n\n"
        "心当たりがない場合は、このメールを破棄してください。",
    )


def reset_email(to: str, origin: str, token: str) -> Email:
    return Email(
        to,
        "【LifeSync】パスワードの再設定",
        "次のリンクから新しいパスワードを設定してください（1時間有効、1回限り）。\n\n"
        f"{origin}/reset-password#token={token}\n\n"
        "心当たりがない場合は、このメールを破棄してください。パスワードは変わりません。",
    )
