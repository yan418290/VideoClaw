# -*- coding: utf-8 -*-
import json
import os
import re
import tempfile
import time

# 会话 ID 仅允许字母数字、下划线与连字符，防止路径遍历。
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def validate_session_id(session_id: str) -> bool:
    return bool(isinstance(session_id, str) and _SESSION_ID_RE.match(session_id))


class SessionManager:
    """Manages chat sessions persistence"""
    def __init__(self, data_dir="code/data"):
        self.data_dir = data_dir
        if not os.path.exists(data_dir):
            os.makedirs(data_dir)

    def _get_file(self, session_id):
        if not validate_session_id(session_id):
            raise ValueError(f"非法 session_id: {session_id!r}")
        return os.path.join(self.data_dir, f"{session_id}.json")

    def list_sessions(self):
        """List all sessions ordered by modification time"""
        sessions = []
        if not os.path.exists(self.data_dir):
            return sessions

        files = [f for f in os.listdir(self.data_dir) if f.endswith('.json')]
        for f in files:
            try:
                path = os.path.join(self.data_dir, f)
                with open(path, 'r', encoding='utf-8') as fs:
                    data = json.load(fs)
                    # title, id, last_updated
                    sessions.append({
                        "id": data.get("id"),
                        "title": data.get("title", "Untitled"),
                        "date": "7days", # Simplification. Real logic would calc date diff
                        "timestamp": os.path.getmtime(path)
                    })
            except Exception:
                continue

        # Sort by timestamp desc
        sessions.sort(key=lambda x: x['timestamp'], reverse=True)
        return sessions

    def get_session(self, session_id):
        """Get full history of a session"""
        try:
            path = self._get_file(session_id)
        except ValueError:
            return None
        if os.path.exists(path):
            try:
                with open(path, 'r', encoding='utf-8') as f:
                    return json.load(f)
            except Exception:
                pass
        return None

    def save_session(self, session_id, title, messages, asset_library=None):
        """Save or update session (atomic write)"""
        data = {
            "id": session_id,
            "title": title,
            "last_updated": time.time(),
            "messages": messages,
            "asset_library": asset_library or {}
        }
        path = self._get_file(session_id)
        dir_path = os.path.dirname(path)
        fd, tmp_path = tempfile.mkstemp(dir=dir_path, suffix='.json')
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            os.replace(tmp_path, path)
        except Exception:
            if os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            raise
