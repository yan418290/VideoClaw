"""创作智能体运行时上下文。

智能体执行期间通过 ContextVar 标记当前智能体，模型客户端据此使用该智能体
独立配置的 API Key / Base URL / 模型，未配置时自动回退到全局配置。
"""

import contextvars
from contextlib import contextmanager
from typing import Iterator, Optional

_current_agent: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    "videoclaw_current_agent", default=None
)


def current_agent() -> Optional[str]:
    """返回当前执行上下文中的智能体标识。"""
    return _current_agent.get()


@contextmanager
def agent_scope(agent: Optional[str]) -> Iterator[None]:
    """在代码块内标记当前智能体。"""
    token = _current_agent.set(agent or None)
    try:
        yield
    finally:
        _current_agent.reset(token)