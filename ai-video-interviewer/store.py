"""Keeps interviews in a database, so a restart or crash never loses a candidate's answers."""
import json
import os
import sqlite3
import threading
from contextlib import contextmanager


class RoomStore:
    """One row per interview room. `edit` gives exclusive access to a room and saves it on exit.

    `target` is a Postgres address or the path of a SQLite file. Both speak the same SQL here. The
    exclusive access is per process, so run exactly one copy of this service.
    """

    def __init__(self, target):
        self.kind = "Postgres" if target.startswith(("postgres://", "postgresql://")) else "SQLite"
        self._db_lock = threading.Lock()
        self._room_locks = {}
        if self.kind == "Postgres":
            from psycopg_pool import ConnectionPool

            # Connections are checked before use, because a sleeping database drops them. Prepared
            # statements are off because a pooled address may switch servers between queries.
            self._pool = ConnectionPool(target, min_size=0, max_size=4, max_idle=60, timeout=30, check=ConnectionPool.check_connection,
                                        kwargs={"autocommit": True, "prepare_threshold": None}, open=True)
        else:
            folder = os.path.dirname(target)
            if folder:
                os.makedirs(folder, exist_ok=True)
            self._db = sqlite3.connect(target, check_same_thread=False, isolation_level=None)
            self._db.execute("PRAGMA journal_mode=WAL")
        self._run(
            "CREATE TABLE IF NOT EXISTS interview_rooms (id TEXT PRIMARY KEY, interview_id TEXT UNIQUE, created_at DOUBLE PRECISION NOT NULL, data TEXT NOT NULL)"
        )

    def _run(self, sql, args=()):
        if self.kind == "Postgres":
            with self._pool.connection() as connection:
                cursor = connection.execute(sql.replace("?", "%s"), args)
                return cursor.fetchall() if cursor.description else []
        with self._db_lock:
            return self._db.execute(sql, args).fetchall()

    def _lock_for(self, room_id):
        with self._db_lock:
            return self._room_locks.setdefault(room_id, threading.RLock())

    def get(self, room_id):
        rows = self._run("SELECT data FROM interview_rooms WHERE id = ?", (room_id,))
        return json.loads(rows[0][0]) if rows else None

    def find_by_interview(self, interview_id):
        rows = self._run("SELECT id FROM interview_rooms WHERE interview_id = ?", (interview_id,))
        return rows[0][0] if rows else None

    def add(self, room):
        """Returns the id of the stored room, which is an existing one if this interview already has it."""
        self._run(
            "INSERT INTO interview_rooms (id, interview_id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
            (room["id"], room["interview_id"] or None, room["created_at"], json.dumps(room)),
        )
        return self.find_by_interview(room["interview_id"]) if room["interview_id"] else room["id"]

    @contextmanager
    def edit(self, room_id):
        """Yields the room, or None if it doesn't exist. Changes are saved even if the caller returns early."""
        with self._lock_for(room_id):
            room = self.get(room_id)
            try:
                yield room
            finally:
                if room is not None:
                    self._run("UPDATE interview_rooms SET data = ? WHERE id = ?", (json.dumps(room), room_id))

    def ids(self):
        return [row[0] for row in self._run("SELECT id FROM interview_rooms")]

    def delete(self, room_id):
        self._run("DELETE FROM interview_rooms WHERE id = ?", (room_id,))
        with self._db_lock:
            self._room_locks.pop(room_id, None)

    def clear(self):
        self._run("DELETE FROM interview_rooms")
