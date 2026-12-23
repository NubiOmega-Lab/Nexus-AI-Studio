"""Read-only SQLite verification for Milestone 1."""
import sqlite3
import sys

con = sqlite3.connect(f'file:{sys.argv[1]}?mode=ro', uri=True)
for label, query in [
    ('migrations', 'select version from schema_migrations order by version'),
    ('projects', 'select name, root_path, manifest_version from projects'),
    ('sequences', 'select name, width, height, fps_num, fps_den, timebase from sequences'),
    ('checkpoints', 'select count(*) from project_checkpoints'),
    ('settings_keys', 'select key from app_settings'),
]:
    print(label, con.execute(query).fetchall())
con.close()
