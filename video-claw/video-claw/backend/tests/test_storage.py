# -*- coding: utf-8 -*-
"""P2-1 storage 测试：list_tasks 按 mtime 倒序读取、limit 截断与 pipeline 过滤。"""
import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

import pipelines.storage as storage  # noqa: E402


def test_list_tasks_limit_and_pipeline(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "TASK_DATA_DIR", str(tmp_path))
    for index in range(5):
        pipeline = "standard" if index < 3 else "vibe"
        storage.save_task({
            "task_id": f"t{index}",
            "pipeline": pipeline,
            "created_at": f"2026-01-0{index + 1}T00:00:00",
        })

    # 不带过滤：created_at 倒序，limit 截断
    records = storage.list_tasks(limit=2)
    assert [record["task_id"] for record in records] == ["t4", "t3"]

    # 带 pipeline 过滤：过滤后仍按 created_at 倒序
    records = storage.list_tasks(limit=10, pipeline="standard")
    assert [record["task_id"] for record in records] == ["t2", "t1", "t0"]

    # 过滤 + limit：预算内读全量，截断到 limit
    records = storage.list_tasks(limit=2, pipeline="standard")
    assert [record["task_id"] for record in records] == ["t2", "t1"]

    records = storage.list_tasks(limit=10, pipeline="image_text")
    assert records == []


def test_list_tasks_empty_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "TASK_DATA_DIR", str(tmp_path))
    assert storage.list_tasks(limit=10) == []


def test_list_tasks_skips_corrupt_files(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "TASK_DATA_DIR", str(tmp_path))
    storage.save_task({"task_id": "good", "pipeline": "standard", "created_at": "2026-01-02T00:00:00"})
    corrupt = tmp_path / "broken.json"
    corrupt.write_text("{not json", encoding="utf-8")
    records = storage.list_tasks(limit=10)
    assert [record["task_id"] for record in records] == ["good"]
