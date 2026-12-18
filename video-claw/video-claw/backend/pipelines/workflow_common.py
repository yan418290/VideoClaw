"""逐步创作工作流的公共实现（vibe / short_drama 共用）。

两个工作流的「取消当前步骤」逻辑完全同构，抽到这里避免复制漂移。
"""

import asyncio
from typing import Callable, Dict, Optional


async def cancel_running_step(
    session_id: str,
    step: Optional[str],
    *,
    running_steps: Dict[str, str],
    running_tasks: Dict[str, "asyncio.Task"],
    load_session: Callable[[str], dict],
    set_step: Callable[..., None],
    save_session: Callable[[dict], None],
    step_labels: Dict[str, str],
    workflow_error,
) -> dict:
    """取消会话正在运行的步骤，返回刷新后的会话。

    running_steps / running_tasks 是工作流模块自己的运行态字典；
    set_step / save_session / workflow_error / step_labels 由调用方注入。
    """
    session = load_session(session_id)
    running_step = running_steps.get(session_id)
    if not running_step:
        raise workflow_error("当前没有正在运行的步骤", 409)
    if step and step != running_step:
        raise workflow_error(
            f"当前运行的是「{step_labels.get(running_step, running_step)}」步骤", 409
        )

    task = running_tasks.pop(session_id, None)
    if task and not task.done():
        task.cancel()
        try:
            await asyncio.wait_for(task, timeout=1.0)
        except (asyncio.CancelledError, asyncio.TimeoutError):
            pass
        except Exception:  # noqa: BLE001 - 取消后不关心具体异常
            pass
    running_steps.pop(session_id, None)

    session = load_session(session_id)
    entry = session["steps"][running_step]
    # 步骤恰好已经完成/失败时保留原结果，避免误标为取消
    if entry["status"] not in ("completed", "error"):
        set_step(
            session,
            running_step,
            "cancelled",
            error="已取消",
            artifact_data=entry.get("artifact"),
        )
        save_session(session)
    return session
