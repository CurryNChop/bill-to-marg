"""Runs on each Vercel deploy, after dependencies are installed: database changes, then the admin login."""
import os
import subprocess
import sys

if not (os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")):
    sys.exit("DATABASE_URL is not set. Add a Neon Postgres database to the Vercel project first (see README).")
for cmd in (["migrate", "--noinput"], ["ensureadmin"]):
    subprocess.run([sys.executable, "manage.py", *cmd], check=True)
