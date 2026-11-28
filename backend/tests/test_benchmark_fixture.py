"""Validate the repeatable benchmark fixture/checker in CI, without timing shared runners."""

from datetime import date

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.api.dependencies import get_settings
from app.core.clock import today_jst
from app.core.config import Settings
from app.db.session import create_db_engine
from app.main import create_app
from scripts.benchmark_api import OWNER, ROOT, cases, check_response, populate


def prepare(path, transactions=1000, events=200):
    url = f"sqlite:///{path}"
    config = Config(str(ROOT / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    try:
        dataset = populate(engine, transactions, events)
    finally:
        engine.dispose()
    return url, dataset


def test_benchmark_data_all_api_cases_and_foreign_sentinels(tmp_path):
    url, dataset = prepare(tmp_path / "benchmark.db")
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=OWNER
    )
    app.dependency_overrides[today_jst] = lambda: date(2026, 11, 14)
    with TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as client:
        results = {}
        for name, path in cases(dataset):
            response = client.get(path)
            assert response.status_code == 200
            results[name] = check_response(path, response.json(), dataset)
    assert results["transactions-dense-page"] == {"total": 800, "page_items": 50}
    assert results["events-dense-page"] == {"total": 160, "page_items": 60}
    assert results["summary-dense"]["total"] == 800
    assert results["summary-typical"]["total"] == 200


def test_benchmark_fixture_is_reproducible(tmp_path):
    _, first = prepare(tmp_path / "first.db", 50, 20)
    _, second = prepare(tmp_path / "second.db", 50, 20)
    assert first == second
