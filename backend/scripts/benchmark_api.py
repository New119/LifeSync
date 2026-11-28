"""LS-12: deterministic temporary DB + real loopback HTTP, never development data.

Run from backend: uv run python -m scripts.benchmark_api --output /tmp/ls12-perf.json
The output contains all samples; the temporary database and server are always removed.
"""

import argparse
import http.client
import json
import math
import os
import platform
import random
import sqlite3
import statistics
import subprocess
import sys
import time
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlencode, urlsplit
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, func, select

from app.db.seed import initialize
from app.db.session import create_db_engine
from app.models import Budget, Category, Event, Transaction

ROOT = Path(__file__).resolve().parents[1]
OWNER = uuid5(NAMESPACE_URL, "lifesync:ls12:benchmark:owner")
OTHER = uuid5(NAMESPACE_URL, "lifesync:ls12:benchmark:other")
JST = ZoneInfo("Asia/Tokyo")
STAMP = datetime(2024, 1, 1, tzinfo=UTC)


def populate(engine: Engine, transactions=10000, events=2000, seed=1201):
    """Primary owner gets the full NFR dataset, plus one foreign sentinel of each kind."""
    if transactions < 10 or events < 10:
        raise ValueError("At least 10 transactions/events are required")
    rng = random.Random(seed)
    for owner in (OWNER, OTHER):
        initialize(engine, owner)
    with engine.connect() as connection:
        categories = connection.execute(
            select(Category.id, Category.kind)
            .where(Category.user_id == str(OWNER))
            .order_by(Category.sort_order, Category.id)
        ).all()
        foreign_category = connection.scalar(
            select(Category.id).where(Category.user_id == str(OTHER), Category.kind == "expense")
        )
    groups = {
        kind: [row.id for row in categories if row.kind == kind] for kind in ("income", "expense")
    }

    def common(label, index, owner=OWNER):
        return dict(
            id=str(uuid5(owner, f"{seed}:{label}:{index}")),
            user_id=str(owner),
            created_at=STAMP + timedelta(seconds=index),
            updated_at=STAMP,
            version=1,
        )

    event_rows = []
    for index in range(events):
        day = date(2024, 2 if index % 5 == 0 else 3, rng.randint(1, 28))
        start = datetime.combine(day, datetime.min.time(), JST) + timedelta(hours=index % 24)
        all_day = index % 2 == 0
        event_rows.append(
            common("event", index)
            | dict(
                title=f"性能検証予定{index}",
                note="固定シードのダミーデータ",
                all_day=all_day,
                start_date=day if all_day else None,
                end_date=day + timedelta(days=1) if all_day else None,
                start_at=None if all_day else start,
                end_at=None if all_day else start + timedelta(hours=1),
            )
        )
    transaction_rows = []
    for index in range(transactions):
        kind = "income" if index % 7 == 0 else "expense"
        transaction_rows.append(
            common("transaction", index)
            | dict(
                kind=kind,
                amount_yen=rng.randint(1, 200000),
                occurred_on=date(2024, 2 if index % 5 == 0 else 3, rng.randint(1, 28)),
                category_id=rng.choice(groups[kind]),
                payment_method="credit_card",
                event_id=event_rows[index % events]["id"]
                if kind == "expense" and index % 3
                else None,
                note="性能検証専用",
            )
        )
    foreign_event = event_rows[1] | common("foreign-event", 0, OTHER)
    foreign_transaction = (
        transaction_rows[1]
        | common("foreign-transaction", 0, OTHER)
        | dict(
            kind="expense",
            category_id=foreign_category,
            event_id=foreign_event["id"],
            amount_yen=999999999,
        )
    )
    with engine.begin() as connection:
        connection.execute(Event.__table__.insert(), event_rows + [foreign_event])
        connection.execute(Transaction.__table__.insert(), transaction_rows + [foreign_transaction])
        connection.execute(
            Budget.__table__.insert(),
            [
                common("budget", month) | dict(month_start=date(2024, month, 1), amount_yen=500000)
                for month in (2, 3)
            ],
        )
    with engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        assert connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        assert connection.exec_driver_sql("PRAGMA integrity_check").scalar() == "ok"
        assert connection.scalar(select(func.count()).select_from(Event)) == events + 1
        assert connection.scalar(select(func.count()).select_from(Transaction)) == transactions + 1
        assert connection.scalar(
            select(func.sum(Transaction.amount_yen)).where(Transaction.user_id == str(OWNER))
        ) == sum(row["amount_yen"] for row in transaction_rows)
    return dict(
        events=event_rows,
        transactions=transaction_rows,
        category=groups["expense"][0],
        seed=seed,
        primary_events=events,
        primary_transactions=transactions,
        foreign_events=1,
        foreign_transactions=1,
    )


def cases(dataset):
    queries = [
        ("events-typical", "events", dict(from_="2024-02-01", to="2024-03-01", limit=50)),
        (
            "events-dense-page",
            "events",
            dict(from_="2024-03-01", to="2024-04-01", limit=100, offset=100),
        ),
        ("transactions-typical", "transactions", dict(month="2024-02", limit=50)),
        ("transactions-dense-page", "transactions", dict(month="2024-03", limit=50, offset=50)),
        (
            "transactions-filtered",
            "transactions",
            dict(
                month="2024-03",
                kind="expense",
                category_id=dataset["category"],
                unlinked="true",
                limit=50,
            ),
        ),
        ("summary-typical", "summaries/monthly", dict(month="2024-02")),
        ("summary-dense", "summaries/monthly", dict(month="2024-03")),
        ("budget", "budgets/2024-03", {}),
    ]
    return [
        (
            name,
            "/api/v1/"
            + path
            + (
                "?"
                + urlencode(
                    {"from" if key == "from_" else key: value for key, value in params.items()}
                )
                if params
                else ""
            ),
        )
        for name, path, params in queries
    ]


def check_response(path, body, dataset):
    """Independent Python expectations from generated rows, including exact ordered page IDs."""
    query = {key: values[0] for key, values in parse_qs(urlsplit(path).query).items()}
    if "/budgets/" in path:
        assert body["month"] == "2024-03" and body["budget"]["amount_yen"] == 500000
        assert body["budget"]["user_id"] == str(OWNER)
        return {"total": 1, "page_items": 1}
    if "/events?" in path:
        start, end = [
            datetime.fromisoformat(query[key]).replace(tzinfo=JST) for key in ("from", "to")
        ]
        rows = [
            row
            for row in dataset["events"]
            if (
                row["start_date"] < end.date() and row["end_date"] > start.date()
                if row["all_day"]
                else row["start_at"] < end and row["end_at"] > start
            )
        ]
        rows.sort(key=lambda row: (row["created_at"], row["id"]), reverse=True)
    else:
        rows = [
            row
            for row in dataset["transactions"]
            if row["occurred_on"].isoformat()[:7] == query["month"]
        ]
        for key in ("kind", "category_id"):
            if key in query:
                rows = [row for row in rows if row[key] == query[key]]
        if query.get("unlinked") == "true":
            rows = [row for row in rows if row["event_id"] is None]
        income = sum(row["amount_yen"] for row in rows if row["kind"] == "income")
        expense = sum(row["amount_yen"] for row in rows if row["kind"] == "expense")
        assert body["income_yen"] == income and body["expense_yen"] == expense
        if "/summaries/" in path:
            by_category = Counter()
            for row in rows:
                if row["kind"] == "expense":
                    by_category[row["category_id"]] += row["amount_yen"]
            assert {row["category_id"]: row["amount_yen"] for row in body["by_category"]} == dict(
                by_category
            )
            assert body["balance_yen"] == income - expense
            assert body["budget_yen"] == 500000 and body["remaining_yen"] == 500000 - expense
            assert math.isclose(body["budget_usage_rate"], expense / 500000)
            assert body["month"] == query["month"]
            assert body["timezone"] == "Asia/Tokyo" and body["currency"] == "JPY"
            return dict(
                total=len(rows),
                income_yen=income,
                expense_yen=expense,
                category_count=len(by_category),
            )
        rows.sort(key=lambda row: (row["occurred_on"], row["created_at"], row["id"]), reverse=True)
    offset, limit = int(query.get("offset", 0)), int(query.get("limit", 50))
    assert body["total"] == len(rows)
    assert body["offset"] == offset and body["limit"] == limit
    assert [row["id"] for row in body["items"]] == [
        row["id"] for row in rows[offset : offset + limit]
    ]
    assert all(row["user_id"] == str(OWNER) for row in body["items"])
    return dict(total=len(rows), page_items=len(body["items"]))


def serve(database):
    import uvicorn

    from app.api.dependencies import get_settings
    from app.core.config import Settings
    from app.main import create_app

    database = Path(database).resolve()
    if database.name != "benchmark.db" or not database.parent.name.startswith("lifesync-ls12-"):
        raise ValueError("Only a generated temporary benchmark DB is allowed")
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=f"sqlite:///{database}", local_user_id=OWNER
    )
    uvicorn.run(
        app, host="127.0.0.1", port=8000, proxy_headers=False, log_level="warning", access_log=False
    )


def environment():
    cpu = next(
        (
            line.split(":", 1)[1].strip()
            for line in Path("/proc/cpuinfo").read_text().splitlines()
            if line.startswith("model name")
        ),
        "unknown",
    )
    return dict(
        os=platform.platform(),
        python=platform.python_version(),
        sqlite=sqlite3.sqlite_version,
        cpu=cpu,
        logical_cpus=os.cpu_count(),
        memory_bytes=os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES"),
        load_average=os.getloadavg(),
        timezone=os.environ.get("TZ", "system default"),
        timestamp_jst=datetime.now(JST).isoformat(),
        server="uvicorn, 1 process, 127.0.0.1:8000, access log off, WAL off",
        method="sequential HTTP/1.1 keep-alive; perf_counter_ns; JSON validation after timer",
    )


def run(output, samples=100, warmups=5, transactions=10000, events=2000):
    if samples < 1 or warmups < 1 or Path(output).suffix != ".json":
        raise ValueError("Positive samples/warmups and a .json report path are required")
    report = dict(environment=environment(), samples=samples, warmups=warmups, results=[])
    with TemporaryDirectory(prefix="lifesync-ls12-") as temporary:
        database = Path(temporary) / "benchmark.db"
        config = Config(str(ROOT / "alembic.ini"))
        config.attributes["database_url"] = f"sqlite:///{database}"
        command.upgrade(config, "head")
        engine = create_db_engine(f"sqlite:///{database}")
        try:
            dataset = populate(engine, transactions, events)
        finally:
            engine.dispose()
        report["dataset"] = {
            key: value
            for key, value in dataset.items()
            if key not in ("events", "transactions", "category")
        }
        # Never reuse or stop an already-running service on this port.
        probe = http.client.HTTPConnection("127.0.0.1", 8000, timeout=1)
        try:
            probe.connect()
        except ConnectionRefusedError:
            pass
        else:
            raise RuntimeError("Port 8000 is occupied; stop the other service explicitly")
        finally:
            probe.close()
        with (Path(temporary) / "server.log").open("w+") as log:
            process = subprocess.Popen(
                [sys.executable, "-m", "scripts.benchmark_api", "--serve", str(database)],
                cwd=ROOT,
                stdout=log,
                stderr=log,
            )
            connection = http.client.HTTPConnection("127.0.0.1", 8000, timeout=10)
            try:
                for _ in range(200):
                    if process.poll() is not None:
                        log.seek(0)
                        raise RuntimeError(log.read())
                    try:
                        connection.request("GET", "/api/v1/me")
                        response = connection.getresponse()
                        assert response.status == 200 and json.loads(response.read())["id"] == str(
                            OWNER
                        )
                        break
                    except OSError:
                        connection.close()
                        time.sleep(0.05)
                else:
                    raise RuntimeError("Benchmark API did not start")
                for name, path in cases(dataset):
                    timings, statuses, expected = [], Counter(), None
                    for index in range(warmups + samples):
                        start = time.perf_counter_ns()
                        connection.request("GET", path)
                        response = connection.getresponse()
                        payload = response.read()
                        elapsed = (time.perf_counter_ns() - start) / 1_000_000
                        assert response.status == 200, (path, response.status)
                        expected = check_response(path, json.loads(payload), dataset)
                        if index >= warmups:
                            timings.append(elapsed)
                            statuses[response.status] += 1
                    p95 = sorted(timings)[math.ceil(0.95 * len(timings)) - 1]
                    report["results"].append(
                        dict(
                            name=name,
                            url=path,
                            expected=expected,
                            samples_ms=timings,
                            p50_ms=statistics.median(timings),
                            p95_ms=p95,
                            max_ms=max(timings),
                            statuses=dict(statuses),
                            success_rate=1,
                            target_ms=500,
                            passed=p95 <= 500,
                        )
                    )
                    print(
                        f"{name}: p50={statistics.median(timings):.2f} p95={p95:.2f}ms", flush=True
                    )
            finally:
                connection.close()
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
    Path(output).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--samples", type=int, default=100)
    parser.add_argument("--warmups", type=int, default=5)
    parser.add_argument("--serve", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.serve:
        serve(args.serve)
    elif args.output:
        result = run(args.output, args.samples, args.warmups)
        sys.exit(0 if all(row["passed"] for row in result["results"]) else 1)
    else:
        parser.error("--output is required")
