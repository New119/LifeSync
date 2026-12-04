from uuid import UUID, uuid5

from sqlalchemy import Engine
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.core.config import Settings
from app.db.session import create_db_engine
from app.models import Category, User

EXPENSE_CATEGORIES = (
    "食費",
    "交通費",
    "日用品",
    "娯楽",
    "美容",
    "健康",
    "通信/サブスク",
    "その他支出",
)
INCOME_CATEGORIES = ("給与", "バイト収入", "その他収入")


def initialize(engine: Engine, user_id: UUID) -> None:
    insert = sqlite_insert if engine.dialect.name == "sqlite" else pg_insert
    owner = str(user_id)
    with engine.begin() as connection:
        connection.execute(
            insert(User)
            .values(
                id=owner,
                display_name="ローカルユーザー",
                timezone="Asia/Tokyo",
                currency="JPY",
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )
        for kind, names in [("expense", EXPENSE_CATEGORIES), ("income", INCOME_CATEGORIES)]:
            for order, name in enumerate(names):
                connection.execute(
                    insert(Category)
                    .values(
                        id=str(uuid5(user_id, f"{kind}:{name}")),
                        user_id=owner,
                        kind=kind,
                        name=name,
                        sort_order=order,
                    )
                    .on_conflict_do_nothing(index_elements=["user_id", "kind", "name"])
                )


def main() -> None:
    settings = Settings()
    if settings.local_user_id is None:
        raise SystemExit("LOCAL_USER_ID に生成したUUIDを設定してください。")
    engine = create_db_engine(settings.database_url)
    try:
        initialize(engine, settings.local_user_id)
    finally:
        engine.dispose()
    print("初期ユーザー・カテゴリを確認しました。")


if __name__ == "__main__":
    main()
