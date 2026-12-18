# -*- coding: utf-8 -*-
"""P1-1/产品5 队列测试：类别并发档位、排队与运行中取消、is_cancelled 标记。"""
import asyncio
import sys
import os

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from pipelines.queue import TaskQueue, TaskCancelled  # noqa: E402


def test_category_limits_read_from_config():
    queue = TaskQueue()
    assert queue._limit("text") == 2
    assert queue._limit("image") == 2
    assert queue._limit("video") == 1
    assert queue._limit("unknown-category") == 1


def test_queued_task_cancelled_raises_and_marks():
    async def main():
        queue = TaskQueue()
        started = asyncio.Event()
        release = asyncio.Event()

        async def first_job():
            started.set()
            await release.wait()

        holder = queue.start("t-running", first_job, None, "video")
        await asyncio.wait_for(started.wait(), timeout=2)

        outcome = {}

        async def second_job():
            pass

        async def runner():
            try:
                await queue.run("t-queued", second_job, None, "video")
                outcome["result"] = "done"
            except TaskCancelled:
                outcome["result"] = "cancelled"

        waiter = asyncio.create_task(runner())
        await asyncio.sleep(0.05)
        # video 上限 1，第二个任务应还在排队
        assert queue.position("t-queued") == 1
        assert queue.cancel("t-queued") is True
        await asyncio.wait_for(waiter, timeout=2)
        assert outcome["result"] == "cancelled"
        assert queue.is_cancelled("t-queued")
        # 未取消的任务不受影响
        assert not queue.is_cancelled("t-running")

        release.set()
        await asyncio.wait_for(holder, timeout=2)

    asyncio.run(main())


def test_running_task_cancel_interrupts_coroutine():
    async def main():
        queue = TaskQueue()
        started = asyncio.Event()

        async def job():
            started.set()
            await asyncio.sleep(10)
            return "late"

        task = asyncio.create_task(queue.run("t-live", job, None, "video"))
        await asyncio.wait_for(started.wait(), timeout=2)
        assert queue.is_active("t-live")
        assert queue.cancel("t-live") is True
        with pytest.raises(asyncio.CancelledError):
            await task
        assert queue.is_cancelled("t-live")
        assert not queue.is_active("t-live")

    asyncio.run(main())


def test_snapshot_reports_active_waiting_and_limits():
    async def main():
        queue = TaskQueue()
        started = asyncio.Event()
        release = asyncio.Event()

        async def running_job():
            started.set()
            await release.wait()

        holder = queue.start("t-running", running_job, None, "video")
        await asyncio.wait_for(started.wait(), timeout=2)

        async def noop_job():
            return None

        queued = [queue.start(f"t-q{i}", noop_job, None, "video") for i in range(2)]
        await asyncio.sleep(0.05)

        snapshot = queue.snapshot()
        assert snapshot["waiting_total"] == 2
        assert snapshot["active_total"] == 1
        video = snapshot["categories"]["video"]
        assert video["limit"] == 1
        assert video["active"] == 1
        assert [w["position"] for w in video["waiting"]] == [1, 2]
        assert video["waiting"][0]["task_id"] == "t-q0"
        # 空闲类别也出现在快照里，便于前端统一渲染
        assert snapshot["categories"]["text"]["active"] == 0
        assert snapshot["categories"]["text"]["limit"] == 2

        release.set()
        await asyncio.wait_for(holder, timeout=2)
        for task in queued:
            await asyncio.wait_for(task, timeout=2)

    asyncio.run(main())


def test_unknown_task_cancel_returns_false():
    queue = TaskQueue()
    assert queue.cancel("no-such-task") is False
    assert not queue.is_cancelled("no-such-task")
    assert queue.position("no-such-task") == 0


def test_is_cancelled_ignores_empty_id():
    queue = TaskQueue()
    assert not queue.is_cancelled("")
    assert not queue.is_cancelled(None)
