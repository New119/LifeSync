from alembic import context

from app import models  # noqa: F401
from app.core.config import Settings
from app.db.base import Base, UTCDateTime
from app.db.session import create_db_engine

config = context.config
target_metadata = Base.metadata
url = config.attributes.get("database_url") or Settings().database_url


def render_item(type_, obj, autogen_context):
    if type_ == "type" and isinstance(obj, UTCDateTime):
        return 'sa.DateTime(timezone=True).with_variant(sa.DateTime(), "sqlite")'
    return False


if context.is_offline_mode():
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_db_engine(url)
    try:
        with engine.connect() as connection:
            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                compare_type=True,
                render_item=render_item,
            )
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
