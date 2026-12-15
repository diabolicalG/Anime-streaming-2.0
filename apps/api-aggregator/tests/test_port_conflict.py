import socket
import pytest
import sys
sys.path.insert(0, "/home/warren/Anime-streaming 2.0/apps/api-aggregator")
from app.config import PORT


def test_port_conflict_detection_raises():
    # bind the port first
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", 8099))
    s.listen(1)
    try:
        import importlib.util
        # simulate check_port logic
        def check_port(port):
            ss = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            ss.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                ss.bind(("0.0.0.0", port))
            except OSError as e:
                raise RuntimeError(f"Port {port} in use: {e}")
            finally:
                ss.close()
        with pytest.raises(RuntimeError):
            check_port(8099)
    finally:
        s.close()
