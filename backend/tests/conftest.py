from tests.dbutil import drop_created


def pytest_sessionfinish(session, exitstatus):
    drop_created()
