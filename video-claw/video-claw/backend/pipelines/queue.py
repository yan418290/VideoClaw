"""全局任务队列。

pipeline 任务与临时工作台任务共用。支持按类别（text / image / video）配置
不同的并发档位，其余任务按提交顺序排队，支持随时取消排队中或执行中的任务。

取消语义：排队中的任务直接移出队列；执行中的任务会中断其协程
（线程池里已提交的同步调用无法强行终止，但结果会被丢弃——
执行方通过 `task_queue.is_cancelled()` 判断后不写入产物与费用）。
"""

import asyncio
import logging
import time
from typing import Any, Callable, Dict, List, Optional, Set

logger = logging.getLogger(__name__)

# 已取消任务的标记保留时长（用于执行方丢弃迟到产物/费用）
_CANCELLED_TTL = 6 * 3600.0
_CANCELLED_MAX = 512


class TaskCancelled(Exception):
    """队列中的任务在开始执行前被取消时抛出。"""

    def __init__(self, task_id: str):
        super().__init__(f"Task cancelled: {task_id}")
        self.task_id = task_id


class _QueueItem:
    __slots__ = ("task_id", "job", "on_start", "caller_task", "turn", "cancelled", "category")

    def __init__(
        self,
        task_id: str,
        job: Callable[[], Any],
        on_start: Optional[Callable[[], Any]],
        caller_task: Optional[asyncio.Task],
        category: str,
    ):
        self.task_id = task_id
        self.job = job
        self.on_start = on_start
        self.caller_task = caller_task
        self.turn = asyncio.Event()
        self.cancelled = False
        self.category = category


class TaskQueue:
    """按类别并发的 FIFO 队列，所有操作都在事件循环线程内完成，无需额外加锁。"""

    def __init__(self) -> None:
        self._waiting: List[_QueueItem] = []
        self._active: Set[_QueueItem] = set()
        self._background: set = set()
        self._cancelled: Dict[str, float] = {}

    # ── 对外接口 ────────────────────────────────────────────────────────────

    async def run(
        self,
        task_id: str,
        job: Callable[[], Any],
        on_start: Optional[Callable[[], Any]] = None,
        category: str = "default",
    ) -> Any:
        item = self._enqueue(task_id, job, on_start, asyncio.current_task(), category)
        return await self._execute(item)

    def start(
        self,
        task_id: str,
        job: Callable[[], Any],
        on_start: Optional[Callable[[], Any]] = None,
        category: str = "default",
    ) -> "asyncio.Task":
        """在同一进程内以独立协程启动一个排队任务，并持有引用防止被回收。"""
        item = self._enqueue(task_id, job, on_start, None, category)
        task = asyncio.create_task(self._execute(item))
        item.caller_task = task
        self._background.add(task)
        task.add_done_callback(self._reap)
        return task

    def cancel(self, task_id: str) -> bool:
        """取消任务：排队中则移出队列，执行中则中断对应协程并标记取消。"""
        for item in list(self._waiting):
            if item.task_id == task_id:
                item.cancelled = True
                self._waiting.remove(item)
                self._mark_cancelled(task_id)
                item.turn.set()
                logger.info("Queued task cancelled: task_id=%s", task_id)
                return True
        for item in list(self._active):
            if item.task_id == task_id:
                self._mark_cancelled(task_id)
                caller = item.caller_task
                if caller is not None and not caller.done():
                    caller.cancel()
                logger.info("Running task cancelled: task_id=%s", task_id)
                return True
        return False

    def is_cancelled(self, task_id: Any) -> bool:
        """任务是否已被用户取消（供执行方丢弃迟到的产物与费用）。"""
        if not task_id:
            return False
        self._prune_cancelled()
        return str(task_id) in self._cancelled

    def position(self, task_id: str) -> int:
        for index, item in enumerate(self._waiting):
            if item.task_id == task_id:
                return index + 1
        return 0

    def positions(self) -> Dict[str, int]:
        return {item.task_id: index + 1 for index, item in enumerate(self._waiting)}

    def is_active(self, task_id: str) -> bool:
        return any(item.task_id == task_id for item in self._active)

    def snapshot(self) -> Dict[str, Any]:
        """队列现状快照：各类别并发上限、执行中数量与等待列表（含排位）。"""
        active_counts: Dict[str, int] = {}
        for item in self._active:
            active_counts[item.category] = active_counts.get(item.category, 0) + 1
        waiting: List[Dict[str, Any]] = [
            {"task_id": item.task_id, "category": item.category, "position": index + 1}
            for index, item in enumerate(self._waiting)
            if not item.cancelled
        ]
        categories: Dict[str, Dict[str, Any]] = {}
        known = set(active_counts) | {w["category"] for w in waiting} | {"text", "image", "video"}
        for category in sorted(known):
            categories[category] = {
                "limit": self._limit(category),
                "active": active_counts.get(category, 0),
                "waiting": [w for w in waiting if w["category"] == category],
            }
        return {
            "categories": categories,
            "waiting_total": len(waiting),
            "active_total": sum(active_counts.values()),
        }

    # ── 内部实现 ────────────────────────────────────────────────────────────

    async def _execute(self, item: _QueueItem) -> Any:
        try:
            await item.turn.wait()
            if item.cancelled:
                raise TaskCancelled(item.task_id)
            if item.on_start is not None:
                started = item.on_start()
                if asyncio.iscoroutine(started):
                    await started
            return await item.job()
        finally:
            self._release(item)

    def _enqueue(
        self,
        task_id: str,
        job: Callable[[], Any],
        on_start: Optional[Callable[[], Any]],
        caller_task: Optional["asyncio.Task"] = None,
        category: str = "default",
    ) -> _QueueItem:
        item = _QueueItem(task_id, job, on_start, caller_task, category or "default")
        self._waiting.append(item)
        self._pump()
        return item

    def _reap(self, task: "asyncio.Task") -> None:
        """回收已结束的协程，并取回异常避免输出未处理告警。"""
        self._background.discard(task)
        if not task.cancelled():
            task.exception()

    def _limit(self, category: str) -> int:
        """类别的并发上限，来自配置 queue_concurrency（缺省 1）。"""
        try:
            from config import settings

            # Config 没有 __getattr__，先读类属性 QUEUE_CONCURRENCY，再退回实例属性
            table = getattr(type(settings), "QUEUE_CONCURRENCY", None)
            if not table:
                table = getattr(settings, "queue_concurrency", None) or {}
            value = int(table.get(category, table.get("default", 1)))
        except Exception:
            return 1
        return max(1, value)

    def _pump(self) -> None:
        """扫描等待队列，把所有仍有并发余量的类别队首任务激活。"""
        progressed = True
        while progressed and self._waiting:
            progressed = False
            for item in list(self._waiting):
                if item.cancelled:
                    self._waiting.remove(item)
                    item.turn.set()
                    continue
                if len(self._active) >= self._limit(item.category):
                    continue
                self._waiting.remove(item)
                self._active.add(item)
                item.turn.set()
                progressed = True
                logger.info(
                    "Task queue activated: task_id=%s category=%s waiting=%d active=%d",
                    item.task_id,
                    item.category,
                    len(self._waiting),
                    len(self._active),
                )

    def _release(self, item: _QueueItem) -> None:
        if item in self._waiting:
            self._waiting.remove(item)
        if item in self._active:
            self._active.discard(item)
            self._pump()

    def _mark_cancelled(self, task_id: str) -> None:
        self._cancelled[str(task_id)] = time.monotonic()
        self._prune_cancelled()

    def _prune_cancelled(self) -> None:
        if len(self._cancelled) <= _CANCELLED_MAX:
            return
        deadline = time.monotonic() - _CANCELLED_TTL
        self._cancelled = {k: v for k, v in self._cancelled.items() if v >= deadline}
        if len(self._cancelled) > _CANCELLED_MAX:
            oldest = sorted(self._cancelled.items(), key=lambda kv: kv[1])
            self._cancelled = dict(oldest[len(oldest) - _CANCELLED_MAX:])


task_queue = TaskQueue()
