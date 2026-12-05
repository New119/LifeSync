"""Login credential administration on the PC (LS-14). PC access is the recovery path.

Usage (from backend/):
    uv run python -m app.auth_admin setup            # first time
    uv run python -m app.auth_admin setup --reset    # new password + new TOTP, revokes sessions
    uv run python -m app.auth_admin revoke-sessions  # sign out every device
    uv run python -m app.auth_admin status
    uv run python -m app.auth_admin set-email you@example.com  # login ID for public (LS-17)
"""

import argparse
import getpass
import sys
import time
from collections.abc import Callable
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import Settings
from app.core.credentials import match_totp, new_totp_secret, otpauth_uri, password_problem
from app.db.session import create_db_engine
from app.models import AuthCredential, AuthSession, User
from app.services import accounts, auth
from app.services import email as mail


def _group(secret: str) -> str:
    return " ".join(secret[i : i + 4] for i in range(0, len(secret), 4))


def main(
    argv: list[str] | None = None,
    *,
    ask: Callable[[str], str] = input,
    ask_secret: Callable[[str], str] = getpass.getpass,
    now: Callable[[], float] = time.time,
) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.auth_admin", description="LifeSyncのログイン情報を管理する"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("setup", help="パスワードと二段階認証を設定する")
    setup.add_argument("--reset", action="store_true", help="既存の設定を置き換える")
    commands.add_parser("revoke-sessions", help="すべての端末をログアウトさせる")
    commands.add_parser("status", help="設定状況を表示する")
    set_email = commands.add_parser(
        "set-email", help="公開モード（public）でログインに使うメールアドレスを設定する"
    )
    set_email.add_argument("email")
    set_email.add_argument(
        "--verified",
        action="store_true",
        help="確認メールを送らずに確認済みにする（本人のアドレスであることを確かめた場合のみ）",
    )
    args = parser.parse_args(argv)

    try:
        settings = Settings()
    except Exception:
        print("失敗しました: .env の設定を確認してください。", file=sys.stderr)
        return 1
    if settings.local_user_id is None:
        print("失敗しました: .env に LOCAL_USER_ID を設定してください。", file=sys.stderr)
        return 1
    owner = settings.local_user_id
    engine = create_db_engine(settings.database_url)
    try:
        with Session(engine) as session:
            try:
                user = session.get(User, str(owner))
                existing = session.get(AuthCredential, str(owner))
                sessions = session.scalar(
                    select(func.count())
                    .select_from(AuthSession)
                    .where(AuthSession.user_id == str(owner))
                )
            except Exception:
                print(
                    "失敗しました: DBを読み取れません。`uv run alembic upgrade head` と初期化を"
                    "実行してください。",
                    file=sys.stderr,
                )
                return 1
            session.rollback()
            if user is None:
                print("失敗しました: 初期化（python -m app.db.seed）を先に実行してください。")
                return 1
            if args.command == "status":
                print(f"ログイン情報: {'設定済み' if existing else '未設定'}")
                if user.email:
                    state = "確認済み" if user.email_verified_at else "未確認"
                    print(f"メールアドレス: {user.email}（{state}）")
                print(f"有効なセッション: {sessions}件 / 接続モード: {settings.access_mode}")
                if existing and existing.locked_until:
                    print(f"ロック期限(UTC): {existing.locked_until:%Y-%m-%d %H:%M}")
                return 0
            if args.command == "set-email":
                return _set_email(session, settings, owner, args.email, args.verified)
            if args.command == "revoke-sessions":
                count = auth.revoke_sessions(session, owner)
                print(f"{count}件のセッションを失効させました。")
                return 0
            if existing is not None and not args.reset:
                print(
                    "失敗しました: 既に設定済みです。置き換える場合は --reset を指定してください。",
                    file=sys.stderr,
                )
                return 1
            password = ask_secret("新しいパスワード（12〜128文字）: ")
            problem = password_problem(password)
            if problem:
                print(f"失敗しました: {problem}", file=sys.stderr)
                return 1
            if ask_secret("もう一度入力: ") != password:
                print("失敗しました: パスワードが一致しません。", file=sys.stderr)
                return 1
            secret = new_totp_secret()
            print(
                "\n認証アプリ（Google Authenticator、Microsoft Authenticator等）で"
                "「セットアップキーを入力」を選び、次のキーを登録してください。"
                "\n種類は「時間ベース」です。このキーは他人に見せないでください。\n"
            )
            print(f"  アカウント名: LifeSync\n  キー: {_group(secret)}\n")
            print(f"  otpauth URI（対応アプリ用）: {otpauth_uri(secret)}\n")
            used: int | None = None
            for _ in range(3):
                code = ask("認証アプリに表示された6桁のコード: ").strip()
                used = match_totp(secret, code, now(), None)
                if used is not None:
                    break
                print("コードが一致しません。端末の時刻設定とキーを確認してください。")
            else:
                print("失敗しました: 確認できなかったため保存していません。", file=sys.stderr)
                return 1
            auth.set_credentials(session, owner, password, secret, used)
            print("ログイン情報を保存し、既存のセッションをすべて失効させました。")
            return 0
    finally:
        engine.dispose()


def _set_email(
    session: Session, settings: Settings, owner: UUID, value: str, verified: bool
) -> int:
    email = accounts.normalize_email(value)
    if email is None:
        print("失敗しました: メールアドレスの形式を確認してください。", file=sys.stderr)
        return 1
    if not accounts.set_email(session, owner, email):
        print("失敗しました: このメールアドレスは別のユーザーが使っています。", file=sys.stderr)
        return 1
    if verified:
        session.execute(
            update(User).where(User.id == str(owner)).values(email_verified_at=clock.now_utc())
        )
        session.commit()
        print("メールアドレスを設定し、確認済みにしました。パスワードと二段階認証は今のままです。")
        return 0
    if settings.email_backend == "console" and settings.public_origin:
        accounts.issue_verification(session, mail.ConsoleSender(), settings.public_origin, owner)
        print("メールアドレスを設定しました。確認のリンクをログに出力しました。")
        return 0
    print(
        "メールアドレスを設定しました（未確認）。メール送信の設定後に確認メールを送るか、"
        "本人のアドレスなら --verified を付けて実行し直してください。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
