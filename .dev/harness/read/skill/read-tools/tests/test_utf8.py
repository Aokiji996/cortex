import json
import os
import subprocess
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


def test_a_script_speaks_utf8_through_a_pipe_of_another_code_page():
    # As on Windows, where a pipe takes the system's code page and → or 汉字 would stop the script.
    code = "import json, sys; sys.path.insert(0, sys.argv[1]); import utf8; print(json.dumps(json.load(sys.stdin), ensure_ascii=False))"
    said = "Kalman → 卡尔曼"
    env = {k: v for k, v in os.environ.items() if k != "PYTHONUTF8"} | {"PYTHONIOENCODING": "cp1252"}
    done = subprocess.run([sys.executable, "-c", code, str(SCRIPTS)], env=env, capture_output=True, timeout=30,
                          input=json.dumps(said, ensure_ascii=False).encode())
    assert done.returncode == 0, done.stderr.decode()
    assert json.loads(done.stdout.decode("utf-8")) == said
