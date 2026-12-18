# -*- coding: utf-8 -*-
"""轻量级依赖指纹：用于判断上游素材/提示词变化后，下游产物是否需要失效重生成。

设计目标：
- 只依赖文件路径、大小、修改时间，不读取文件内容，成本极低；
- 输入相同的依赖产生相同指纹（含排序与类型归一化）；
- 指纹随 payload 一起持久化，作为“缓存是否命中”的唯一依据。
"""

import hashlib
import json
import os


def file_signature(path: str) -> str:
    """返回单个文件的轻量签名；文件不存在时返回空串。"""
    if not path:
        return ""
    abs_path = os.path.abspath(str(path))
    try:
        stat = os.stat(abs_path)
    except OSError:
        return ""
    return f"{abs_path}|{stat.st_size}|{stat.st_mtime_ns}"


def file_signatures(paths) -> list:
    """返回多个文件的签名列表（保持传入顺序）。"""
    return [file_signature(path) for path in (paths or [])]


def compute_fingerprint(payload) -> str:
    """把任意可序列化的依赖描述归一化后计算 sha1 指纹。"""
    try:
        text = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    except (TypeError, ValueError):
        text = repr(payload)
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]
