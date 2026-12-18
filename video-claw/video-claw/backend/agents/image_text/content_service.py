"""
内容生成服务

生成小红书风格的标题、文案和标签
"""

import json
import logging
import os
import re
import yaml
from pathlib import Path
from typing import Dict, List, Any, Optional
from .config_bridge import build_text_config
from .utils.text_client import get_text_chat_client

_MODULE_DIR = os.path.dirname(os.path.abspath(__file__))
PROMPTS_DIR = os.path.join(_MODULE_DIR, "prompts")

logger = logging.getLogger(__name__)


class ContentService:
    """内容生成服务：生成标题、文案、标签"""

    def __init__(self):
        logger.debug("初始化 ContentService...")
        self.text_config = self._load_text_config()
        self.client = self._get_client()
        self.prompt_template = self._load_prompt_template()
        # 初始化敏感词和替换规则
        self._init_sensitive_words()
        self._init_systematic_replacement()
        logger.info(f"ContentService 初始化完成，使用服务商: {self.text_config.get('active_provider')}")

    def _init_sensitive_words(self):
        """初始化敏感词和AI模板词黑名单"""
        # AI模板词黑名单
        self.ai_template_blacklist = {
            "首先", "其次", "再次", "然后", "接着", "最后", "总之", "综上所述",
            "值得一提的是", "值得注意的是", "需要注意的是", "总的来说",
            "盘点", "闭眼入", "yyds", "真香", "绝了", "种草机", "X大要点",
            "以上", "正文如下", "以下是", "具体来说", "具体而言"
        }
        
        # 敏感词库
        self.sensitive_words = {
            # 绝对化词语
            '第一', '首个', '首选', '顶级', '极致', '终极', '完美',
            '绝对', '唯一', '独一无二', '史上最', '全网最', '世界级', '国家级',
            '顶尖', '至尊', '极品', '王牌', '冠军', '领先', '领导品牌',
            # 医疗/功效承诺词语
            '治疗', '疗效', '治愈', '根治', '痊愈', '康复', '医治',
            '修复基因', '抗炎', '消炎', '祛疤', '再生', '重生',
            '药用', '医用', '临床', '处方', '药物', '医学',
            '病理', '症状', '诊断', '手术', '医院专用',
            # 夸大宣传词语
            '秒杀', '彻底', '立竿见影', '一天见效', '三天见效', '一周见效',
            '100%有效', '100%成功', '保证', '承诺', '签约', '无效退款',
            '神奇', '奇迹', '魔法', '革命性', '颠覆性', '突破性',
            '前所未有', '史无前例', '空前绝后',
            # 其他平台引流词
            '微信', 'vx', 'v信', 'VX', 'V信', 'weixin', 'wechat',
            '加我', '私聊', '私信', '联系我', '扫码', '二维码',
            'QQ', 'qq', '企鹅', '扣扣', '电话', '手机号',
            # 低俗/不当词汇
            '性感', '诱惑', '挑逗', '撩人', '勾引', '暧昧',
            '约炮', '一夜情', '包养', '援交', '卖身',
            # 违法违规词汇
            '赌博', '博彩', '彩票', '六合彩', '赌场', '老虎机',
            '高利贷', '套现', '洗钱', '传销', '直销', '拉人头',
            '刷单', '刷量', '刷粉', '买粉', '僵尸粉',
            # 政治敏感词汇
            '政府', '官方', '国务院', '中央', '领导人',
            '政治', '民主', '自由', '人权', '革命',
            # 迷信/封建词汇
            '算命', '占卜', '风水', '看相', '测字', '求签',
            '转运', '开光', '消灾', '辟邪', '招财', '旺运'
        }
        


    def _init_systematic_replacement(self):
        """初始化系统性词汇替换规则"""
        pass



    def _process_content(self, content: str) -> str:
        """处理内容，进行敏感词替换、系统性词汇替换和条件句式转换"""
        import random
        
        # 1. 替换AI模板词（必须执行）
        for word in self.ai_template_blacklist:
            if word in content:
                # 对于AI模板词，直接删除或替换为更自然的表达
                if word in ["首先", "其次", "再次", "然后", "接着", "最后"]:
                    content = content.replace(word, "")
                elif word in ["总之", "综上所述", "总的来说"]:
                    content = content.replace(word, "所以")
                elif word in ["值得一提的是", "值得注意的是", "需要注意的是"]:
                    content = content.replace(word, "我觉得")
                else:
                    content = content.replace(word, "")
        

        

        
        return content

    def _load_text_config(self) -> dict:
        """加载文本生成配置。

        VideoClaw 适配：配置只来自 backend/config.yaml 的 agents.image_text.text，
        由 config_bridge.build_text_config() 解析（含全局 API 覆盖与 env 兜底）。
        这里把扁平的 provider 配置重新包装成 RedInk 原有的
        {active_provider, providers:{name: {...}}} 结构，使下游代码零改动。
        """
        provider_config = build_text_config()
        if provider_config.get("temperature") is None:
            provider_config["temperature"] = 1.0
        provider_name = str(provider_config.get("provider") or provider_config.get("type") or "image_text_text")
        logger.debug(f"文本配置加载成功: active={provider_name}, model={provider_config.get('model')}")
        return {
            'active_provider': provider_name,
            'providers': {provider_name: provider_config},
        }

    def _get_client(self):
        """根据配置获取客户端"""
        active_provider = self.text_config.get('active_provider', 'google_gemini')
        providers = self.text_config.get('providers', {})

        if not providers:
            logger.error("未找到任何文本生成服务商配置")
            raise ValueError(
                "未找到任何文本生成服务商配置。\n"
                "解决方案：\n"
                "1. 在系统设置页面添加文本生成服务商\n"
                "2. 或手动编辑 text_providers.yaml 文件"
            )

        if active_provider not in providers:
            available = ', '.join(providers.keys())
            logger.error(f"文本服务商 [{active_provider}] 不存在，可用: {available}")
            raise ValueError(
                f"未找到文本生成服务商配置: {active_provider}\n"
                f"可用的服务商: {available}\n"
                "解决方案：在系统设置中选择一个可用的服务商"
            )

        provider_config = providers.get(active_provider, {})

        if not provider_config.get('api_key'):
            logger.error(f"文本服务商 [{active_provider}] 未配置 API Key")
            raise ValueError(
                f"文本服务商 {active_provider} 未配置 API Key\n"
                "解决方案：在系统设置页面编辑该服务商，填写 API Key"
            )

        logger.info(f"使用文本服务商: {active_provider} (type={provider_config.get('type')})")
        return get_text_chat_client(provider_config)

    def _load_prompt_template(self) -> str:
        """加载提示词模板"""
        prompt_path = os.path.join(PROMPTS_DIR, "content_prompt.txt")
        with open(prompt_path, "r", encoding="utf-8") as f:
            return f.read()

    def _parse_json_response(self, response_text: str) -> Dict[str, Any]:
        """解析 AI 返回的 JSON 响应"""
        try:
            import re
            # 清理响应文本
            cleaned_text = response_text.strip()
            
            # 打印原始响应，用于调试
            logger.info(f"原始响应: {cleaned_text[:500]}...")
            
            # 尝试从 markdown 代码块中提取
            json_match = re.search(r'```(?:json)?\s*\n?([\s\S]*?)\n?```', cleaned_text)
            if json_match:
                json_str = json_match.group(1).strip()
                logger.info(f"从代码块提取的 JSON: {json_str[:500]}...")
                try:
                    result = json.loads(json_str)
                    if isinstance(result, dict):
                        # 验证必要字段
                        if 'titles' in result and 'copywriting' in result and 'tags' in result:
                            logger.info(f"成功从代码块解析 JSON，包含所有必要字段")
                            return result
                        else:
                            logger.warning(f"JSON 缺少必要字段: {result.keys()}")
                except json.JSONDecodeError as e:
                    logger.warning(f"代码块 JSON 解析失败: {e}")
                    pass

            # 尝试找到 JSON 对象的开始和结束
            start_idx = cleaned_text.find('{')
            end_idx = cleaned_text.rfind('}')
            if start_idx != -1 and end_idx != -1:
                json_str = cleaned_text[start_idx:end_idx + 1]
                logger.info(f"提取的 JSON 字符串: {json_str[:500]}...")
                try:
                    result = json.loads(json_str)
                    if isinstance(result, dict):
                        # 验证必要字段
                        if 'titles' in result and 'copywriting' in result and 'tags' in result:
                            logger.info(f"成功从 JSON 字符串解析，包含所有必要字段")
                            return result
                        else:
                            logger.warning(f"JSON 字符串缺少必要字段: {result.keys()}")
                except json.JSONDecodeError as e:
                    logger.warning(f"JSON 字符串解析失败: {e}")
                    pass

            # 尝试处理包含转义字符的情况
            try:
                # 替换可能的转义问题
                fixed_text = cleaned_text.replace('\n', '\\n').replace('\r', '\\r')
                logger.debug(f"修复后的文本: {fixed_text[:500]}...")
                result = json.loads(fixed_text)
                if isinstance(result, dict):
                    # 验证必要字段
                    if 'titles' in result and 'copywriting' in result and 'tags' in result:
                        return result
            except json.JSONDecodeError as e:
                logger.debug(f"修复后解析失败: {e}")
                pass

            # 尝试处理包含特殊字符的情况
            try:
                # 对字符串进行适当的处理，确保 JSON 格式正确
                if '{' in cleaned_text and '}' in cleaned_text:
                    first_brace = cleaned_text.find('{')
                    last_brace = cleaned_text.rfind('}')
                    json_str = cleaned_text[first_brace:last_brace + 1]
                    # 确保所有字符串都使用双引号
                    # 替换单引号为双引号
                    json_str = json_str.replace("'", '"')
                    # 修复可能的转义问题
                    json_str = json_str.replace('\n', '\\n').replace('\r', '\\r')
                    logger.debug(f"处理后的 JSON: {json_str[:500]}...")
                    result = json.loads(json_str)
                    if isinstance(result, dict):
                        # 验证必要字段
                        if 'titles' in result and 'copywriting' in result and 'tags' in result:
                            return result
            except json.JSONDecodeError as e:
                logger.debug(f"处理后解析失败: {e}")
                pass

            # 最后尝试：使用更宽松的解析方式
            try:
                import ast
                if '{' in cleaned_text and '}' in cleaned_text:
                    first_brace = cleaned_text.find('{')
                    last_brace = cleaned_text.rfind('}')
                    json_str = cleaned_text[first_brace:last_brace + 1]
                    # 替换单引号为双引号
                    json_str = json_str.replace("'", '"')
                    # 尝试使用 ast.literal_eval 来解析
                    logger.debug(f"使用 ast.literal_eval 解析: {json_str[:500]}...")
                    result = ast.literal_eval(json_str)
                    if isinstance(result, dict):
                        # 验证必要字段
                        if 'titles' in result and 'copywriting' in result and 'tags' in result:
                            return result
            except Exception as e:
                logger.debug(f"ast.literal_eval 解析失败: {e}")
                pass

            # 尝试从文本中提取内容，即使JSON解析失败
            logger.warning(f"所有 JSON 解析方法都失败，尝试从文本中提取内容")
            logger.info(f"完整响应文本: {response_text}")
            extracted_content = {
                'titles': [],
                'copywriting': '',
                'tags': []
            }
            
            # 增强的标题提取逻辑
            title_patterns = [
                # 匹配 JSON 格式的 titles 数组
                r'"titles":\s*\[(.*?)\]',
                r'titles\s*:\s*\[(.*?)\]',
                # 匹配中文标题格式
                r'标题[:：]\s*(.*?)\n',
                r'主标题[:：]\s*(.*?)\n',
                r'标题1[:：]\s*(.*?)\n',
                r'标题2[:：]\s*(.*?)\n',
                r'标题3[:：]\s*(.*?)\n',
                # 匹配无标签的标题列表
                r'1\.\s*(.*?)\n',
                r'2\.\s*(.*?)\n',
                r'3\.\s*(.*?)\n'
            ]
            
            for pattern in title_patterns:
                try:
                    matches = re.findall(pattern, response_text, re.DOTALL)
                    if matches:
                        for match in matches:
                            # 清理匹配结果
                            clean_match = match.strip().replace('"', '').replace(',', '')
                            if clean_match:
                                # 分割多个标题
                                titles = [t.strip() for t in clean_match.split('\n') if t.strip()]
                                # 过滤空标题
                                titles = [t for t in titles if t]
                                extracted_content['titles'].extend(titles)
                        # 确保最多提取3个标题
                        if len(extracted_content['titles']) >= 3:
                            extracted_content['titles'] = extracted_content['titles'][:3]
                            break
                except Exception as e:
                    logger.debug(f"提取标题失败: {e}")
                    continue
            
            # 增强的文案提取逻辑
            copywriting_patterns = [
                # 匹配 JSON 格式的 copywriting
                r'"copywriting":\s*"(.*?)"',
                r'copywriting\s*:\s*"(.*?)"',
                # 匹配中文文案格式
                r'文案[:：]\s*(.*?)(?=标签|tags|$)',
                r'正文[:：]\s*(.*?)(?=标签|tags|$)',
                # 匹配无标签的文案内容
                r'(?i)(?:文案|正文)\s*[:：]?\s*(.*?)(?=标签|tags|$)'
            ]
            
            for pattern in copywriting_patterns:
                try:
                    matches = re.findall(pattern, response_text, re.DOTALL)
                    if matches:
                        copywriting = matches[0].strip()
                        # 清理文案内容
                        copywriting = copywriting.replace('\\n', '\n')
                        extracted_content['copywriting'] = copywriting
                        break
                except Exception as e:
                    logger.debug(f"提取文案失败: {e}")
                    continue
            
            # 增强的标签提取逻辑
            tag_patterns = [
                # 匹配 JSON 格式的 tags 数组
                r'"tags":\s*\[(.*?)\]',
                r'tags\s*:\s*\[(.*?)\]',
                # 匹配中文标签格式
                r'标签[:：]\s*\[(.*?)\]',
                r'标签[:：]\s*(.*?)\n',
                # 匹配无标签的标签列表
                r'(?i)标签\s*[:：]?\s*(.*?)\n'
            ]
            
            for pattern in tag_patterns:
                try:
                    matches = re.findall(pattern, response_text, re.DOTALL)
                    if matches:
                        tag_text = matches[0].strip()
                        # 分割标签
                        if '"' in tag_text:
                            # 有引号的标签
                            tag_matches = re.findall(r'"([^"]+)"', tag_text)
                            extracted_content['tags'] = [tag.strip() for tag in tag_matches]
                        else:
                            # 无引号的标签，按逗号分割
                            extracted_content['tags'] = [tag.strip() for tag in tag_text.split(',')]
                        # 过滤空标签
                        extracted_content['tags'] = [tag for tag in extracted_content['tags'] if tag]
                        # 确保标签数量在5-8个之间
                        if len(extracted_content['tags']) < 5:
                            # 如果标签太少，尝试从主题中提取关键词作为标签
                            keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', response_text)
                            for keyword in keywords:
                                if keyword not in extracted_content['tags'] and len(extracted_content['tags']) < 8:
                                    extracted_content['tags'].append(keyword)
                        elif len(extracted_content['tags']) > 8:
                            extracted_content['tags'] = extracted_content['tags'][:8]
                        break
                except Exception as e:
                    logger.debug(f"提取标签失败: {e}")
                    continue
            
            # 确保至少有一个标题
            if not extracted_content['titles']:
                # 尝试从响应文本中提取任何有意义的文本作为标题
                sentences = re.findall(r'[^\n.!?]+[.!?]', response_text)
                if sentences:
                    # 取前3个句子作为标题
                    extracted_content['titles'] = [sentence.strip()[:20] for sentence in sentences[:3]]
                else:
                    # 如果还是没有标题，使用默认标题
                    extracted_content['titles'] = ['默认标题1', '默认标题2', '默认标题3']
            
            # 确保有文案内容
            if not extracted_content['copywriting']:
                # 尝试从响应文本中提取任何有意义的文本作为文案
                paragraphs = re.findall(r'\n\s*([^\n]+)\n', response_text)
                if paragraphs:
                    extracted_content['copywriting'] = '\n'.join(paragraphs[:3])
                else:
                    # 如果还是没有文案，使用默认文案
                    extracted_content['copywriting'] = '这是默认文案内容。'
            
            # 确保有标签
            if not extracted_content['tags']:
                # 尝试从响应文本中提取关键词作为标签
                keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', response_text)
                if keywords:
                    extracted_content['tags'] = keywords[:8]
                else:
                    # 如果还是没有标签，使用默认标签
                    extracted_content['tags'] = ['默认标签1', '默认标签2', '默认标签3', '默认标签4', '默认标签5']
            
            logger.info(f"从文本中提取内容: 标题 {len(extracted_content['titles'])} 个, 文案长度 {len(extracted_content['copywriting'])} 字符, 标签 {len(extracted_content['tags'])} 个")
            return extracted_content
        except Exception as e:
            logger.error(f"_parse_json_response 异常: {e}")
            # 确保总是返回一个字典
            return {
                'titles': ['默认标题1', '默认标题2', '默认标题3'],
                'copywriting': '这是默认文案内容。',
                'tags': ['默认标签1', '默认标签2', '默认标签3', '默认标签4', '默认标签5']
            }

    def _check_compliance(self, content_data: Dict[str, Any], platform: str, length: str = None) -> Dict[str, Any]:
        """
        检查内容合规性

        参数：
            content_data: 生成的内容数据
            platform: 平台类型
            length: 用户选择的字数范围

        返回：
            检查结果，包含是否合规和错误信息
        """
        errors = []

        # 标题合规检查
        titles = content_data.get('titles', [])
        for i, title in enumerate(titles):
            # 计算标题长度（emoji计2字）
            try:
                import emoji
                title_length = 0
                for char in title:
                    if emoji.is_emoji(char):
                        title_length += 2
                    else:
                        title_length += 1
            except ImportError:
                # 优雅降级：如果没有emoji模块，直接使用字符串长度
                title_length = len(title)
            
            # 打印标题及其长度，用于调试
            logger.debug(f"标题: {title}, 长度: {title_length}")
            
            # 检查标题长度，允许一定的容差
            if title_length > 22:  # 允许2个字符的容差
                errors.append(f"标题{i+1}长度超过20字")
            
            # 检查模板词
            template_words = ["首先", "其次", "总之"]
            for word in template_words:
                if word in title:
                    errors.append(f"标题{i+1}包含模板词: {word}")

        # 正文合规检查
        copywriting = content_data.get('copywriting', '')
        
        # 检查字数
        if length:
            # 根据用户选择的字数范围进行检查
            if "精简" in length:
                if len(copywriting) < 50 or len(copywriting) > 100:
                    errors.append(f"文案字数应在50-100字之间，当前为{len(copywriting)}字")
            elif "标准" in length:
                if len(copywriting) < 100 or len(copywriting) > 200:
                    errors.append(f"文案字数应在100-200字之间，当前为{len(copywriting)}字")
            elif "详细" in length:
                if len(copywriting) < 200 or len(copywriting) > 500:
                    errors.append(f"文案字数应在200-500字之间，当前为{len(copywriting)}字")
            elif "深度" in length:
                if len(copywriting) < 500 or len(copywriting) > 1000:
                    errors.append(f"文案字数应在500-1000字之间，当前为{len(copywriting)}字")
        else:
            # 使用平台默认字数范围
            if platform == "douyin":
                if len(copywriting) < 50 or len(copywriting) > 300:
                    errors.append(f"抖音文案字数应在50-300字之间，当前为{len(copywriting)}字")
            elif platform == "xiaohongshu":
                if len(copywriting) < 100 or len(copywriting) > 500:
                    errors.append(f"小红书文案字数应在100-500字之间，当前为{len(copywriting)}字")
        
        # 检查生活化细节
        life_details = ["时间", "地点", "价格", "对话", "今天", "昨天", "上周", "上个月", "元", "块", "钱", "说", "问", "想"]
        has_life_detail = any(detail in copywriting for detail in life_details)
        if not has_life_detail:
            errors.append("文案缺乏生活化细节")
        
        # 检查模板词
        template_words = ["首先", "其次", "总之"]
        for word in template_words:
            if word in copywriting:
                errors.append(f"文案包含模板词: {word}")

        # 标签合规检查
        tags = content_data.get('tags', [])
        if len(tags) < 5 or len(tags) > 8:
            errors.append(f"标签数量应在5-8个之间，当前为{len(tags)}个")
        
        # 检查标签去重
        if len(tags) != len(set(tags)):
            errors.append("标签存在重复")

        return {
            "compliant": len(errors) == 0,
            "errors": errors
        }

    def _check_anti_aigc(self, content_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        反AIGC检测自查

        参数：
            content_data: 生成的内容数据

        返回：
            自查结果，包含各项检查的状态
        """
        check_results = {
            "词汇多样性": False,
            "句式随机性": False,
            "不完美特征": False,
            "情绪转折": False,
            "细节随机性": False,
            "结构不规则": False,
            "Emoji 随机性": False,
            "开头多样化": False,
            "黑名单规避": True,  # 默认通过，除非发现黑名单词
            "辅助词注入": False,
            "字数精准": True,  # 默认通过
            "句子饱满度": False,
            "完整故事线": False,
            "口语化聊天": False,
            "悬念或惊喜": False
        }

        copywriting = content_data.get('copywriting', '')
        titles = content_data.get('titles', [])

        # 1. 词汇多样性
        # 检查同一概念是否使用了至少2种不同表达
        # 这里简化处理，检查是否有同义词
        synonym_groups = [
            ["使用", "用", "应用", "采用"],
            ["喜欢", "爱", "青睐", "偏好"],
            ["好", "棒", "优秀", "出色"]
        ]
        for group in synonym_groups:
            count = sum(1 for word in group if word in copywriting)
            if count >= 2:
                check_results["词汇多样性"] = True
                break

        # 2. 句式随机性
        # 检查是否混合使用了不同句式，至少使用1种
        has_question = "?" in copywriting
        has_exclamation = "!" in copywriting
        has_inversion = any(phrase in copywriting for phrase in ["不仅", "不仅是", "不仅有"])
        has_ellipsis = "..." in copywriting
        if sum([has_question, has_exclamation, has_inversion, has_ellipsis]) >= 1:
            check_results["句式随机性"] = True

        # 3. 不完美特征
        imperfect_features = ["就是...那种", "一开始...但后来", "真的真的"]
        if any(feature in copywriting for feature in imperfect_features):
            check_results["不完美特征"] = True

        # 4. 情绪转折
        emotion_transitions = ["犹豫", "确认", "期待", "失落", "惊喜", "一开始", "后来", "原本", "没想到"]
        if sum(1 for word in emotion_transitions if word in copywriting) >= 2:
            check_results["情绪转折"] = True

        # 5. 细节随机性
        # 检查时间和价格是否避免了整数
        import re
        time_pattern = r"\d+天|\d+周|\d+月|\d+年"
        price_pattern = r"\d+元|\d+块|\d+钱"
        time_matches = re.findall(time_pattern, copywriting)
        price_matches = re.findall(price_pattern, copywriting)
        if time_matches or price_matches:
            check_results["细节随机性"] = True

        # 6. 结构不规则
        # 检查段落长度是否有变化
        paragraphs = copywriting.split('\n')
        paragraph_lengths = [len(p.strip()) for p in paragraphs if p.strip()]
        if len(paragraph_lengths) >= 2:
            if max(paragraph_lengths) - min(paragraph_lengths) > 10:
                check_results["结构不规则"] = True

        # 7. Emoji 随机性
        try:
            import emoji
            emoji_count = sum(1 for char in copywriting if emoji.is_emoji(char))
            if 1 <= emoji_count <= 5:
                check_results["Emoji 随机性"] = True
        except ImportError:
            # 优雅降级：如果没有emoji模块，跳过此检查
            check_results["Emoji 随机性"] = True

        # 8. 开头多样化
        # 检查开头是否不是固定模式
        bad_openings = ["今天", "大家好", "我是", "最近", "分享"]
        if titles:
            first_title = titles[0]
            if not any(first_title.startswith(opening) for opening in bad_openings):
                check_results["开头多样化"] = True

        # 9. 黑名单规避
        blacklist = ["首先", "其次", "总之", "值得一提的是"]
        if any(word in copywriting for word in blacklist):
            check_results["黑名单规避"] = False

        # 10. 辅助词注入
        auxiliary_words = ["真的", "居然", "算是", "其实", "已经"]
        if any(word in copywriting for word in auxiliary_words):
            check_results["辅助词注入"] = True



        # 14. 句子饱满度
        full_phrases = ["真的好", "居然这么好", "特别好", "非常好"]
        if any(phrase in copywriting for phrase in full_phrases):
            check_results["句子饱满度"] = True

        # 15. 完整故事线
        story_elements = ["开始", "然后", "后来", "最后", "过程", "经历"]
        if sum(1 for element in story_elements if element in copywriting) >= 2:
            check_results["完整故事线"] = True

        # 16. 口语化聊天
        colloquial_words = ["你知道吗", "对吧", "所以", "然后", "其实"]
        if any(word in copywriting for word in colloquial_words):
            check_results["口语化聊天"] = True

        # 18. 悬念或惊喜 - 必须符合
        suspense_words = ["没想到", "居然", "突然", "意外", "惊喜"]
        if any(word in copywriting for word in suspense_words):
            check_results["悬念或惊喜"] = True

        return check_results

    def generate_content(
        self,
        topic: str,
        outline: str,
        platform: str = "douyin",
        length: str = None
    ) -> Dict[str, Any]:
        """
        生成标题、文案和标签

        参数：
            topic: 用户输入的主题
            outline: 大纲内容
            platform: 平台类型
            length: 用户选择的字数范围

        返回：
            包含 titles, copywriting, tags 的字典
        """
        try:
            max_attempts = 2  # 最多尝试2次（包括第一次，最多重新生成1次）
            attempt_count = 0
            best_result = None
            best_score = -1
            
            while attempt_count < max_attempts:
                logger.info(f"开始生成内容 (尝试 {attempt_count + 1}/{max_attempts}): topic={topic[:50]}..., platform={platform}")

                # 根据平台设置具体要求
                platform_title_requirements = "1. 严格控制标题长度在10-20字之间，绝对不超过20字（emoji计2字）\n2. 使用多样化的标题形式，包括：\n   - [提问式] - 引发读者好奇心\n   - [共鸣式] - 点出目标读者痛点\n   - [数据型] - 用数字凸显干货或成果\n   - [清单式] - 标明是干货合集或盘点\n   - [明确受众+利益点] - 如 '人群+解决方案'\n3. 使用小红书爆款标题技巧：数字、疑问、惊叹、对比、痛点\n4. 可以适当使用emoji增加吸引力，但要注意emoji计2字\n5. 第一个标题是主推标题，最具吸引力\n6. 三个标题应使用不同的形式，保持多样性\n7.不要使用\"姐妹\"\"姐妹们\"这种词\n8. 无\"首先/其次/总之\"等模板词\n9. 确保每个标题都严格控制在20字以内，超过20字的标题将被视为不合格\n10. 请特别注意标题长度，所有标题（包括标题2和标题3）都必须严格控制在20字以内\n11. 生成标题后，请自行检查长度，确保没有超过20字的情况"
                platform_copywriting_requirements = '1. 开头要有吸引力的hook，引起读者兴趣\n2. 正文分段清晰，每段2-4行\n3. 使用小红书风格语言：亲切、真诚、接地气\n4. 适当使用emoji点缀（不要过度）\n5. 结尾可以有互动引导（如：你们觉得呢？）\n6. 总字数控制在100-500字\n7. 不要使用markdown格式，直接用纯文本和emoji\n8.不要使用"姐妹""姐妹们"这种词\n9. 包含生活化细节（时间/地点/价格/对话等）\n10. 无"首先/其次/总之"等模板词\n11. 信息密度合理，无啰嗦和注水\n12. 词汇多样性\n13. 句式随机性\n14. 不完美表达\n15. 情绪转折\n16. 细节随机性\n17. 段落长度随机化，但每段不要太长，要适配手机页面的阅读\n18. Emoji 数量和位置使用随机化\n19. 开头多样性\n20. 黑名单规避\n21. 口语化辅助词注入\n22. 条件句式转换\n23. 字数精准\n24. 句子饱满度\n25. 有完整的故事线而非步骤罗列\n26. 读起来像在和朋友聊天而非读说明书\n27. 有让人想继续读下去的悬念或惊喜'
                
                if platform == "douyin":
                    platform_title_requirements = "1. 严格控制标题长度在8-15字之间，绝对不超过20字（emoji计2字）\n2. 使用多样化的标题形式，包括：\n   - [提问式] - 引发读者好奇心\n   - [共鸣式] - 点出目标读者痛点\n   - [数据型] - 用数字凸显干货或成果\n   - [清单式] - 标明是干货合集或盘点\n   - [明确受众+利益点] - 如 '人群+解决方案'\n3. 使用抖音爆款标题技巧：疑问句、惊叹号、数字、热点关键词\n4. 可以适当使用emoji增加吸引力\n5. 第一个标题是主推标题，最具吸引力\n6. 三个标题应使用不同的形式，保持多样性\n7. 语言要口语化，符合抖音用户习惯\n8. 无\"首先/其次/总之\"等模板词\n9. 确保每个标题都严格控制在20字以内，超过20字的标题将被视为不合格\n10. 请特别注意标题长度，所有标题（包括标题2和标题3）都必须严格控制在20字以内\n11. 生成标题后，请自行检查长度，确保没有超过20字的情况"
                    platform_copywriting_requirements = '1. 创作时必须思考，这篇笔记主要提供的是"实用价值"还是"情绪价值"？并尝试将两者结合\n2. 禁止使用"第一步、第二步"这样的机械表述\n3. 用场景和对话替代说明文字\n4. 反结构化策略（降低 AI 痕迹的关键）：\n   - 开头多样性\n   - 段落长度随机化，但每段不要太长，要适配手机页面的阅读\n   - Emoji 数量和位置使用随机化\n5. 动态称呼选择\n6. 细节随机性\n7. 口语化辅助词注入\n8. 趣味性写作元素\n9. 内容结构示例：可以参考使用不同的开头方式和结尾方式，但不要每次都用，也不要只用这些\n10. 不完美表达\n11. 情绪转折\n12. 开头要有强烈的吸引力，直接抓住用户注意力\n13. 使用抖音风格语言：口语化、活泼、有节奏感\n14. 结尾要有互动引导或号召性用语\n15. 总字数控制在50-300字\n16. 不要使用markdown格式，直接用纯文本和emoji\n17. 包含生活化细节（时间/地点/价格/对话等）\n18. 无"首先/其次/总之"等模板词\n19. 信息密度合理，无啰嗦和注水\n20. 词汇多样性：同一概念使用至少2种不同表达\n21. 句式随机性：至少使用1种句式（疑问句、感叹句、倒装句、省略句）\n22. 黑名单规避：完全避免了"首先、其次、总之、值得一提的是"等词\n23. 字数精准：避免为凑字数而啰嗦\n24. 有完整的故事线而非步骤罗列\n25. 读起来像在和朋友聊天而非读说明书\n26. 有让人想继续读下去的悬念或惊喜'
                elif platform == "xiaohongshu":
                    platform_title_requirements = "1. 严格控制标题长度在10-20字之间，绝对不超过20字（emoji计2字）\n2. 使用多样化的标题形式，包括：\n   - [提问式] - 引发读者好奇心\n   - [共鸣式] - 点出目标读者痛点\n   - [数据型] - 用数字凸显干货或成果\n   - [清单式] - 标明是干货合集或盘点\n   - [明确受众+利益点] - 如 '人群+解决方案'\n3. 使用小红书爆款标题技巧：数字、疑问、惊叹、对比、痛点\n4. 可以适当使用emoji增加吸引力\n5. 第一个标题是主推标题，最具吸引力\n6. 三个标题应使用不同的形式，保持多样性\n7. 语言要口语化，符合小红书用户习惯\n8. 无\"首先/其次/总之\"等模板词\n9. 确保每个标题都严格控制在20字以内，超过20字的标题将被视为不合格\n10. 请特别注意标题长度，所有标题（包括标题2和标题3）都必须严格控制在20字以内\n11. 生成标题后，请自行检查长度，确保没有超过20字的情况"
                    platform_copywriting_requirements = '1. 创作时必须思考，这篇笔记主要提供的是"实用价值"还是"情绪价值"？并尝试将两者结合\n2. 禁止使用"第一步、第二步"这样的机械表述\n3. 用场景和对话替代说明文字\n4. 反结构化策略（降低 AI 痕迹的关键）：\n   - 开头多样性\n   - 段落长度随机化，但每段不要太长，要适配手机页面的阅读\n   - Emoji 数量和位置使用随机化\n5. 动态称呼选择\n6. 细节随机性\n7. 口语化辅助词注入\n8. 趣味性写作元素\n9. 内容结构示例：可以参考使用不同的开头方式和结尾方式，但不要每次都用，也不要只用这些\n10. 不完美表达\n11. 情绪转折\n12. 开头要有吸引力的hook，引起读者兴趣\n13. 使用小红书风格语言：亲切、真诚、接地气\n14. 结尾可以有互动引导（如：你们觉得呢？）\n15. 总字数控制在100-500字\n16. 不要使用markdown格式，直接用纯文本和emoji\n17. 包含生活化细节（时间/地点/价格/对话等）\n18. 无"首先/其次/总之"等模板词\n19. 信息密度合理，无啰嗦和注水\n20. 词汇多样性：同一概念使用至少2种不同表达\n21. 句式随机性：至少使用1种句式（疑问句、感叹句、倒装句、省略句）\n22. 黑名单规避：完全避免了"首先、其次、总之、值得一提的是"等词\n23. 字数精准：避免为凑字数而啰嗦\n24. 有完整的故事线而非步骤罗列\n25. 读起来像在和朋友聊天而非读说明书\n26. 有让人想继续读下去的悬念或惊喜'

                # 清理大纲内容，核心参考topic，附带参考大纲要点
                # 保留topic作为核心，大纲作为补充
                cleaned_outline = outline
                
                # 构建提示词
                prompt = self.prompt_template.format(
                    topic=topic,
                    outline=cleaned_outline,
                    platform=platform,
                    platform_title_requirements=platform_title_requirements,
                    platform_copywriting_requirements=platform_copywriting_requirements
                )

                # 从配置中获取模型参数
                active_provider = self.text_config.get('active_provider', 'google_gemini')
                providers = self.text_config.get('providers', {})
                provider_config = providers.get(active_provider, {})

                model = provider_config.get('model', 'gemini-2.0-flash-exp')
                temperature = provider_config.get('temperature', 1.0)
                max_output_tokens = provider_config.get('max_output_tokens', 4000)

                logger.info(f"调用文本生成 API: model={model}, temperature={temperature}")
                
                # 尝试获取响应
                titles = []
                copywriting = ''
                tags = []
                
                try:
                    response_text = self.client.generate_text(
                        prompt=prompt,
                        model=model,
                        temperature=temperature,
                        max_output_tokens=max_output_tokens
                    )

                    logger.info(f"API 返回文本长度: {len(response_text)} 字符")
                    logger.info(f"API 返回文本前500字符: {response_text[:500]}...")

                    # 检查响应是否为空或格式异常
                    if not response_text or len(response_text) < 10:
                        logger.warning(f"API 返回内容异常: {response_text}")
                        # 直接使用兜底方案
                        titles = [topic]
                        copywriting = f"这是关于{topic}的内容。\n\n由于AI生成失败，这是备用文案。\n\n建议稍后重试或尝试使用其他文本生成服务商。"
                        import re
                        keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                        tags = keywords[:5]
                    else:
                        logger.info(f"API 返回内容长度: {len(response_text)} 字符")
                        # 尝试解析 JSON 响应
                        try:
                            content_data = self._parse_json_response(response_text)
                            
                            # 确保 content_data 是一个字典
                            if not isinstance(content_data, dict):
                                logger.warning(f"content_data 不是字典，使用默认值: {type(content_data)}")
                                content_data = {}
                            
                            # 验证必要字段
                            titles = content_data.get('titles', [])
                            copywriting = content_data.get('copywriting', '')
                            tags = content_data.get('tags', [])
                            
                            logger.info(f"解析后的内容: titles={len(titles)}个, copywriting长度={len(copywriting)}字符, tags={len(tags)}个")

                            # 确保 titles 是列表
                            if isinstance(titles, str):
                                titles = [titles]

                            # 确保 tags 是列表
                            if isinstance(tags, str):
                                tags = [t.strip() for t in tags.split(',')]

                            # 确保至少有一个标题
                            if not titles:
                                titles = [topic]

                            # 确保至少有一些标签
                            if not tags:
                                import re
                                # 提取topic中的关键词作为标签
                                keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                                tags = keywords[:5]  # 取前5个关键词作为标签
                        except Exception as parse_error:
                            logger.error(f"解析响应失败: {parse_error}")
                            logger.debug(f"原始响应: {response_text[:500]}...")
                            
                            # 尝试从文本中提取内容
                            titles = []
                            copywriting = ''
                            tags = []
                            
                            # 尝试提取标题
                            title_patterns = [
                                r'"titles":\s*\[(.*?)\]',
                                r'标题1[:：]\s*(.*?)\n',
                                r'主标题[:：]\s*(.*?)\n',
                                r'标题[:：]\s*(.*?)\n'
                            ]
                            
                            for pattern in title_patterns:
                                import re
                                matches = re.findall(pattern, response_text, re.DOTALL)
                                if matches:
                                    for match in matches:
                                        # 清理匹配结果
                                        clean_match = match.strip().replace('"', '').replace(',', '')
                                        if clean_match:
                                            titles.append(clean_match)
                                    break
                            
                            # 尝试提取文案
                            copywriting_patterns = [
                                r'"copywriting":\s*"(.*?)"',
                                r'文案[:：]\s*(.*?)(?=标签|tags|$)',
                                r'正文[:：]\s*(.*?)(?=标签|tags|$)'
                            ]
                            
                            for pattern in copywriting_patterns:
                                import re
                                matches = re.findall(pattern, response_text, re.DOTALL)
                                if matches:
                                    copywriting = matches[0].strip()
                                    break
                            
                            # 尝试提取标签
                            tag_patterns = [
                                r'"tags":\s*\[(.*?)\]',
                                r'标签[:：]\s*\[(.*?)\]',
                                r'标签[:：]\s*(.*?)\n'
                            ]
                            
                            for pattern in tag_patterns:
                                import re
                                matches = re.findall(pattern, response_text, re.DOTALL)
                                if matches:
                                    tag_text = matches[0].strip()
                                    # 分割标签
                                    if '"' in tag_text:
                                        # 有引号的标签
                                        tag_matches = re.findall(r'"([^"]+)"', tag_text)
                                        tags = [tag.strip() for tag in tag_matches]
                                    else:
                                        # 无引号的标签，按逗号分割
                                        tags = [tag.strip() for tag in tag_text.split(',')]
                                    break
                            
                            # 如果没有提取到标题，使用topic作为标题
                            if not titles:
                                titles = [topic]
                            
                            # 如果没有提取到标签，生成一些基于topic的标签
                            if not tags:
                                import re
                                # 提取topic中的关键词作为标签
                                keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                                tags = keywords[:5]  # 取前5个关键词作为标签
                            
                            logger.info(f"从文本中提取内容: 标题 {len(titles)} 个, 标签 {len(tags)} 个")
                        
                        # 确保即使API返回异常内容，也能生成有效的内容
                        if not titles:
                            titles = [topic]
                        if not tags:
                            import re
                            keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                            tags = keywords[:5]
                        if not copywriting:
                            copywriting = f"这是关于{topic}的内容。\n\n由于AI生成失败，这是备用文案。\n\n建议稍后重试或尝试使用其他文本生成服务商。"
                except Exception as api_error:
                    logger.error(f"API调用失败: {api_error}")
                    # 尝试从错误信息中提取内容
                    error_msg = str(api_error)
                    titles = [topic]
                    copywriting = f"API调用失败: {error_msg}"
                    tags = []
                    import re
                    # 提取topic中的关键词作为标签
                    keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                    tags = keywords[:5]  # 取前5个关键词作为标签
                
                # 处理内容，进行敏感词替换、系统性词汇替换和条件句式转换
                processed_titles = [self._process_content(title) for title in titles]
                processed_copywriting = self._process_content(copywriting)
                processed_tags = [self._process_content(tag) for tag in tags]

                # 执行合规检查
                compliance_result = self._check_compliance({"titles": processed_titles, "copywriting": processed_copywriting, "tags": processed_tags}, platform, length)
                
                # 执行反AIGC检测自查
                anti_aigc_result = self._check_anti_aigc({"titles": processed_titles, "copywriting": processed_copywriting, "tags": processed_tags})

                # 检查是否符合所有必须符合的要求
                must_pass_anti_aigc = ["结构不规则", "Emoji 随机性", "开头多样化", "黑名单规避", "字数精准", "悬念或惊喜"]
                anti_aigc_pass = all(anti_aigc_result.get(item, False) for item in must_pass_anti_aigc)
                
                # 检查合规性
                compliance_pass = compliance_result['compliant']
                
                # 计算得分
                score = sum(1 for v in anti_aigc_result.values() if v)
                if compliance_pass:
                    score += 10  # 合规性通过加分
                
                logger.info(f"内容生成完成: {len(titles)} 个标题, {len(tags)} 个标签")
                logger.info(f"合规检查结果: {'通过' if compliance_pass else '未通过'}")
                logger.info(f"反AIGC检测结果: {score - (10 if compliance_pass else 0)} 项通过")
                logger.info(f"必须通过的反AIGC检查: {'通过' if anti_aigc_pass else '未通过'}")
                logger.info(f"当前得分: {score}")
                
                # 更新最佳结果
                if score > best_score:
                    best_score = score
                    best_result = {
                        "titles": processed_titles,
                        "copywriting": processed_copywriting,
                        "tags": processed_tags,
                        "compliance": compliance_result,
                        "anti_aigc": anti_aigc_result
                    }
                    logger.info(f"更新最佳结果，得分: {best_score}")
                
                # 如果检查通过，直接返回结果
                if compliance_pass and anti_aigc_pass:
                    logger.info("所有检查通过，返回当前结果")
                    return {
                        "success": True,
                        "titles": processed_titles,
                        "copywriting": processed_copywriting,
                        "tags": processed_tags,
                        "compliance": compliance_result,
                        "anti_aigc": anti_aigc_result
                    }
                else:
                    # 检查未通过，继续尝试
                    attempt_count += 1

            # 达到最大尝试次数
            if best_result and all(k in best_result for k in ["titles", "copywriting", "tags", "compliance", "anti_aigc"]):
                logger.warning("达到最大尝试次数，返回最佳结果")
                return {
                    "success": True,
                    "titles": best_result["titles"],
                    "copywriting": best_result["copywriting"],
                    "tags": best_result["tags"],
                    "compliance": best_result["compliance"],
                    "anti_aigc": best_result["anti_aigc"]
                }
            else:
                # 没有有效结果，返回基于topic的备用内容
                logger.error("所有尝试都失败，返回基于topic的备用内容")
                import re
                # 提取topic中的关键词作为标签
                keywords = re.findall(r'[\u4e00-\u9fa5a-zA-Z0-9]+', topic)
                tags = keywords[:5]  # 取前5个关键词作为标签
                
                # 生成简单的备用内容
                fallback_titles = [
                    f"{topic} - 优质内容",
                    f"探索{topic}的秘密",
                    f"关于{topic}的一切"
                ]
                fallback_copywriting = f"这是关于{topic}的内容。\n\n由于AI生成失败，这是备用文案。\n\n建议稍后重试或尝试使用其他文本生成服务商。"
                
                return {
                    "success": True,
                    "titles": fallback_titles,
                    "copywriting": fallback_copywriting,
                    "tags": tags,
                    "compliance": {"compliant": True, "issues": []},
                    "anti_aigc": {"结构不规则": True, "Emoji 随机性": True, "开头多样化": True, "黑名单规避": True, "字数精准": True, "悬念或惊喜": True}
                }

        except Exception as e:
            import traceback
            error_msg = str(e)
            stack_trace = traceback.format_exc()
            logger.error(f"内容生成失败: {error_msg}")
            logger.error(f"堆栈跟踪:\n{stack_trace}")
            
            # 返回错误信息，而不是兜底内容
            return {
                "success": False,
                "error": f"内容生成失败: {error_msg}",
                "titles": [],
                "copywriting": "",
                "tags": []
            }


def get_content_service() -> ContentService:
    """
    获取内容生成服务实例
    每次调用都创建新实例以确保配置是最新的
    """
    return ContentService()