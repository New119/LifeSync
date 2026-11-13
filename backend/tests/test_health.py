from fastapi.testclient import TestClient

from app.main import app


def test_health() -> None:
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://127.0.0.1") as client:
        response = client.get("/api/v1/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}


def test_health_openapi_contract() -> None:
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://127.0.0.1") as client:
        schema = client.get("/openapi.json").json()
        assert "/api/v1/health" in schema["paths"]
        assert (
            schema["components"]["schemas"]["HealthResponse"]["properties"]["status"]["const"]
            == "ok"
        )


def test_unexpected_host_is_rejected() -> None:
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://attacker.example") as client:
        assert client.get("/api/v1/health").status_code == 400


def test_unexpected_origin_is_rejected() -> None:
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://127.0.0.1") as client:
        response = client.get("/api/v1/health", headers={"Origin": "https://attacker.example"})
        assert response.status_code == 403
        assert "access-control-allow-origin" not in response.headers


def test_vite_origin_is_allowed() -> None:
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://127.0.0.1") as client:
        response = client.get("/api/v1/health", headers={"Origin": "http://127.0.0.1:5173"})
        assert response.status_code == 200
