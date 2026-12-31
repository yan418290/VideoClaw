"""黑虎AI创作台 - 整体授权客户端。

与 license-manager 服务端对接：激活（授权码 + 硬件指纹）、本地 RSA-PSS 验签、
心跳保活。整体授权模式下，一个授权码覆盖全部功能，不读取服务端下发的
feature_config 分项开关，只看许可证整体状态：已激活、未到期、联网心跳通过
即全部放行。

策略（接入时确认）：严格在线 —— 只要心跳失败（网络不可达 / 服务端拒绝）就
锁定全部功能（业务 API 返回 403），联网恢复后自动放行。
"""

from license.service import LicenseResult, get_license_service
from license.fingerprint import fingerprint_source, get_hardware_fingerprint
from license.verifier import LicenseVerifyError, verify_license_file

# 授权服务器与产品标识（写死随包分发，变更需要重新打包客户端）
SERVER_URL = "https://oauth.blacktigerai.com"
PRODUCT_CODE = "HEIHU_STUDIO"
APP_NAME = "黑虎AI创作台"
APP_VERSION = "2.0.0"

__all__ = [
    "SERVER_URL",
    "PRODUCT_CODE",
    "APP_NAME",
    "APP_VERSION",
    "LicenseResult",
    "get_license_service",
    "fingerprint_source",
    "get_hardware_fingerprint",
    "LicenseVerifyError",
    "verify_license_file",
]
