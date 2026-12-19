#!/usr/bin/env python3
"""Unified multi-function coding agent.

Combines three capabilities into one entrypoint:
  - code   : Freebuff coding agent (TypeScript CLI, LLM via OpenRouter/Codebuff)
  - chat   : Hermes Agent (general-purpose agent, OpenRouter-backed)
  - scan   : User Scanner (OSINT username/email scanner)
  - gateway: Hermes gateway (Telegram/Discord/Slack/etc.)

OpenRouter is the shared LLM backend. Set OPENROUTER_API_KEY (and optionally
CODEBUFF_API_KEY) in the environment or in a .env file at the repo root.
"""
import os
import sys
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HERMES_DIR = ROOT / "vendor" / "hermes-agent"
SCANNER_DIR = ROOT / "vendor" / "user-scanner"
FREEBUFF_DIR = ROOT  # freebuff cli lives at cli/

# Load .env if present (simple, no dependency)
env_file = ROOT / ".env"
if env_file.exists():
    for line in env_file.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        os.environ.setdefault(key, val)

# Default OpenRouter base URL
os.environ.setdefault("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")

# Defaults so freebuff CLI boots without a full web .env (mirrors sdk/test/setup-env.ts)
_DEFAULTS = {
    "NEXT_PUBLIC_CB_ENVIRONMENT": "dev",
    "NEXT_PUBLIC_CODEBUFF_APP_URL": "http://localhost:3000",
    "NEXT_PUBLIC_SUPPORT_EMAIL": "support@freebuff.com",
    "NEXT_PUBLIC_POSTHOG_API_KEY": "test-posthog-key",
    "NEXT_PUBLIC_POSTHOG_HOST_URL": "https://us.i.posthog.com",
    "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY": "pk_test_placeholder",
    "NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL": "https://billing.stripe.com/p/login/test_placeholder",
    "NEXT_PUBLIC_WEB_PORT": "3000",
    "FREEBUFF_MODE": "true",
}
for _k, _v in _DEFAULTS.items():
    os.environ.setdefault(_k, _v)


def run(cmd, cwd=None, env=None):
    merged = dict(os.environ)
    if env:
        merged.update(env)
    return subprocess.run(cmd, cwd=cwd, env=merged)


def cmd_code(argv):
    bun = os.path.expanduser("~/.bun/bin/bun")
    if not os.path.exists(bun):
        bun = "bun"
    # freebuff cli dev
    return run([bun, "--cwd", str(ROOT / "cli"), "dev", *argv])


def _pm_python():
    """Return the Python 3.14 interpreter staged by hermes' pm bootstrap.

    Hermes' deps are gated on python_version >= '3.14', so the system Python
    (3.12 here) cannot run it. `./agent.py setup` installs the pm interpreter
    under ~/.hermes/tools/python-3.14*/bin/python3.
    """
    import glob
    candidates = sorted(glob.glob(os.path.expanduser("~/.hermes/tools/python-3.14*/bin/python3")))
    return candidates[0] if candidates else sys.executable


def cmd_chat(argv):
    # hermes cli (needs the pm-managed Python 3.14)
    env = {"PYTHONPATH": str(HERMES_DIR)}
    return run([_pm_python(), str(HERMES_DIR / "cli.py"), *argv], cwd=str(HERMES_DIR), env=env)


def cmd_hermes(argv):
    env = {"PYTHONPATH": str(HERMES_DIR)}
    return run([_pm_python(), str(HERMES_DIR / "cli.py"), *argv], cwd=str(HERMES_DIR), env=env)


def cmd_scan(argv):
    env = {"PYTHONPATH": str(SCANNER_DIR)}
    return run([sys.executable, "-m", "user_scanner", *argv], cwd=str(SCANNER_DIR), env=env)


def cmd_setup(argv):
    # Bootstrap hermes-agent's pm-managed Python environment
    setup = HERMES_DIR / "setup-hermes.sh"
    if not setup.exists():
        print("setup-hermes.sh not found")
        return subprocess.run(["false"])
    return run(["bash", str(setup), *argv], cwd=str(HERMES_DIR))


def cmd_gateway(argv):
    # gateway runner entry point: `python -m gateway.run`
    env = {"PYTHONPATH": str(HERMES_DIR)}
    return run([_pm_python(), "-m", "gateway.run", *argv], cwd=str(HERMES_DIR), env=env)


COMMANDS = {
    "setup": cmd_setup,
    "code": cmd_code,
    "chat": cmd_chat,
    "hermes": cmd_hermes,
    "scan": cmd_scan,
    "osint": cmd_scan,
    "gateway": cmd_gateway,
}


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        print("Usage: ./agent.py <command> [args...]")
        print("Commands:", ", ".join(sorted(COMMANDS)))
        sys.exit(0)
    name = sys.argv[1]
    if name not in COMMANDS:
        print(f"Unknown command: {name}")
        print("Available:", ", ".join(sorted(COMMANDS)))
        sys.exit(2)
    rc = COMMANDS[name](sys.argv[2:])
    sys.exit(rc.returncode if rc is not None else 0)


if __name__ == "__main__":
    main()
