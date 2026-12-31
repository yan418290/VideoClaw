# -*- mode: python ; coding: utf-8 -*-
# PyInstaller 打包配置：FastAPI 后端 → onedir 可执行程序
#
# 产物布局（dist/VideoClawBackend/）由 electron-builder 作为 extraResources
# 原样复制进安装包 resources/backend/。
#
# 运行约定（见 desktop/main.js）：
#   - CWD = 用户数据目录（VIDEOCLAW_DATA_DIR），后端按相对路径读写 code/...
#   - VIDEOCLAW_DATA_DIR 注入 userData；未设置时回落到程序目录（开发模式）

import os
from PyInstaller.utils.hooks import collect_submodules

ROOT = os.path.abspath(SPECPATH)  # backend 目录
block_cipher = None

datas = [
    ('config.yaml.example', '.'),
    ('license_rsa_public_key.pem', '.'),
    ('prompts', 'prompts'),
    ('templates', 'templates'),
    ('pipelines/vibe_data', 'pipelines/vibe_data'),
    ('agents/image_text/prompts', 'agents/image_text/prompts'),
    ('doubao_free/vendor', 'doubao_free/vendor'),
]

hiddenimports = (
    collect_submodules('uvicorn')
    + collect_submodules('doubao_free')
    + [
        'anyio._backends._asyncio',
        'httpx',
        'dashscope',
        'edge_tts',
        'PIL._tkinter_finder',
    ]
)

a = Analysis(
    ['api_server.py'],
    pathex=[ROOT],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=[
        'torch',
        'tensorflow',
        'matplotlib',
        'tkinter',
        'PyQt5',
        'IPython',
        'pytest',
        'ruff',
    ],
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='VideoClawBackend',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,  # Electron 主进程捕获 stdout/stderr 做日志
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    name='VideoClawBackend',
)
