# -*- coding: utf-8 -*-
"""P1-2 路径校验测试：_safe_segment / _safe_filename 拒绝路径穿越与非法字符。"""
import os
import sys

import pytest
from fastapi import HTTPException

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from api.routers.image_text import _safe_filename, _safe_segment  # noqa: E402


@pytest.mark.parametrize("bad", [
    "",
    " ",
    "../etc/passwd",
    "..",
    ".",
    "a/b",
    "a\\b",
    "a:b",
    "id?x=1",
    "x" * 161,
])
def test_safe_segment_rejects(bad):
    with pytest.raises(HTTPException):
        _safe_segment(bad, "ID")


@pytest.mark.parametrize("good", ["task_123", "record-1.json", "A.b-c_d"])
def test_safe_segment_accepts(good):
    assert _safe_segment(good, "ID") == good


def test_safe_filename_strips_directory():
    with pytest.raises(HTTPException):
        _safe_filename("../")
    with pytest.raises(HTTPException):
        _safe_filename("")
    assert _safe_filename("a/b.png") == "b.png"
