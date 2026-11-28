import uvicorn

from app.core.config import Settings


def _remote() -> bool:
    try:
        return Settings().access_mode == "remote"
    except Exception:
        return False  # The app itself refuses to start with an invalid remote configuration.


if __name__ == "__main__":
    # Always loopback: remote access arrives through `tailscale serve`, never a public bind.
    uvicorn.run(
        "app.main:app", host="127.0.0.1", port=8000, reload=not _remote(), proxy_headers=False
    )
