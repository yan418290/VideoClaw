"""Central model registry.

All backend model metadata is registered in this file, including provider,
model type, concurrency, pricing, and API capability tags.
"""

import os
import sys

models_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.dirname(models_dir)
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from copy import deepcopy
from typing import Any, Optional

MODEL_CONFIG: dict[str, Any] = {'models': {
            # ---- 豆包免费版（本机逆向服务，无限量、零成本） ----
            'doubao-2.1-turbo': {'name': '豆包 2.1 Turbo（免费版）',
                                 'provider': 'doubao_free',
                                 'type': ['llm', 'vlm'],
                                 'concurrency': 2,
                                 'price_per_1k_input_token': 0,
                                 'price_per_1k_output_token': 0,
                                 'price_text': '免费版 ¥0'},
            'doubao-2.1-pro': {'name': '豆包 2.1 Pro（免费版）',
                               'provider': 'doubao_free',
                               'type': ['llm', 'vlm'],
                               'concurrency': 2,
                               'price_per_1k_input_token': 0,
                               'price_per_1k_output_token': 0,
                               'price_text': '免费版 ¥0'},
            'doubao-2.1': {'name': '豆包 2.1（免费版）',
                           'provider': 'doubao_free',
                           'type': ['llm', 'vlm'],
                           'concurrency': 2,
                           'price_per_1k_input_token': 0,
                           'price_per_1k_output_token': 0,
                           'price_text': '免费版 ¥0'},
            'doubao-think': {'name': '豆包深度思考（免费版）',
                             'provider': 'doubao_free',
                             'type': ['llm'],
                             'concurrency': 2,
                             'price_per_1k_input_token': 0,
                             'price_per_1k_output_token': 0,
                             'price_text': '免费版 ¥0'},
            'doubao-2.1-think': {'name': '豆包 2.1 深度思考（免费版）',
                                 'provider': 'doubao_free',
                                 'type': ['llm'],
                                 'concurrency': 2,
                                 'price_per_1k_input_token': 0,
                                 'price_per_1k_output_token': 0,
                                 'price_text': '免费版 ¥0'},
            'doubao-expert': {'name': '豆包专家模式（免费版）',
                              'provider': 'doubao_free',
                              'type': ['llm'],
                              'concurrency': 2,
                              'price_per_1k_input_token': 0,
                              'price_per_1k_output_token': 0,
                              'price_text': '免费版 ¥0'},
            'doubao-image': {'name': '豆包生图（免费版·去水印）',
                             'provider': 'doubao_free',
                             'type': ['t2i', 'i2i'],
                             'concurrency': 2,
                             'price_per_image': 0,
                             'price_text': '免费版 ¥0',
                             'capabilities': {'ability_type': 'image_generation',
                                              'ability_types': ['text_to_image', 'image_to_image'],
                                              'adapter_ability_types': ['text_to_image', 'image_to_image'],
                                              'input_modalities': ['text', 'image'],
                                              'adapter_input_modalities': ['text', 'image'],
                                              'api_contract_verified': True,
                                              'resolutions': ['720P', '1080P', '2K'],
                                              'ratios': ['1:1', '3:4', '4:3', '9:16', '16:9', '21:9']}},
            'doubao-video': {'name': '豆包视频（免费版·去水印）',
                             'provider': 'doubao_free',
                             'type': ['video'],
                             'concurrency': 1,
                             'price_per_second': 0,
                             'price_text': '免费版 ¥0',
                             'capabilities': {'ability_type': 'image_to_video',
                                              'ability_types': ['text_to_video', 'first_frame_i2v'],
                                              'adapter_ability_types': ['text_to_video', 'first_frame_i2v'],
                                              'input_modalities': ['text', 'image'],
                                              'adapter_input_modalities': ['text', 'image'],
                                              'api_contract_verified': False,
                                              'duration': {'min': 1, 'max': 10, 'integer': True, 'verified': True},
                                              'resolutions': ['720P', '1080P'],
                                              'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'deepseek-chat': {'name': 'DeepSeek Chat',
                              'provider': 'deepseek',
                              'type': ['llm'],
                              'concurrency': 10,
                              'price_per_1k_input_token': 0.002,
                              'price_per_1k_output_token': 0.008},
            'deepseek-reasoner': {'name': 'DeepSeek Reasoner',
                                  'provider': 'deepseek',
                                  'type': ['llm'],
                                  'concurrency': 10,
                                  'price_per_1k_input_token': 0.004,
                                  'price_per_1k_output_token': 0.016},
            'deepseek-v4-flash': {'name': 'DeepSeek V4 Flash',
                                  'provider': 'deepseek',
                                  'type': ['llm'],
                                  'concurrency': 10,
                                  'price_per_1k_input_token': 0.001,
                                  'price_per_1k_output_token': 0.004},
            'deepseek-v4-pro': {'name': 'DeepSeek V4 Pro',
                                'provider': 'deepseek',
                                'type': ['llm'],
                                'concurrency': 10,
                                'price_per_1k_input_token': 0.002,
                                'price_per_1k_output_token': 0.008},
            'gpt-4o': {'name': 'GPT-4o',
                       'provider': 'openai',
                       'type': ['llm'],
                       'concurrency': 10,
                       'price_per_1k_input_token': 0.018,
                       'price_per_1k_output_token': 0.072},
            'gpt-5': {'name': 'GPT-5',
                      'provider': 'openai',
                      'type': ['llm'],
                      'concurrency': 10,
                      'price_per_1k_input_token': 0.02,
                      'price_per_1k_output_token': 0.1},
            'gpt-5.4': {'name': 'GPT-5.4',
                        'provider': 'openai',
                        'type': ['llm', 'vlm'],
                        'concurrency': 10,
                        'price_per_1k_input_token': 0.03,
                        'price_per_1k_output_token': 0.12},
            'qwen3.7-max': {'name': 'Qwen 3.7 Max',
                            'provider': 'dashscope',
                            'family': 'qwen',
                            'type': ['llm'],
                            'concurrency': 10,
                            'price_per_1k_input_token': 0.006,
                            'price_per_1k_output_token': 0.024},
            'qwen3.7-plus': {'name': 'Qwen 3.7 Plus',
                             'provider': 'dashscope',
                             'family': 'qwen',
                             'type': ['vlm'],
                             'concurrency': 10,
                             'price_per_1k_input_token': 0.0008,
                             'price_per_1k_output_token': 0.002},
            'qwen3.5-plus': {'name': 'Qwen 3.5 Plus',
                             'provider': 'dashscope',
                             'family': 'qwen',
                             'type': ['llm', 'vlm'],
                             'concurrency': 10,
                             'price_per_1k_input_token': 0.0008,
                             'price_per_1k_output_token': 0.002},
            'qwen3.6-max-preview': {'name': 'Qwen 3.6 Max Preview',
                                    'provider': 'dashscope',
                                    'family': 'qwen',
                                    'type': ['llm'],
                                    'concurrency': 10,
                                    'price_per_1k_input_token': 0.006,
                                    'price_per_1k_output_token': 0.024},
            'qwen3-max': {'name': 'Qwen 3 Max',
                          'provider': 'dashscope',
                          'family': 'qwen',
                          'type': ['llm'],
                          'concurrency': 10,
                          'price_per_1k_input_token': 0.006,
                          'price_per_1k_output_token': 0.024},
            'deepseek-v3.2': {'name': 'DeepSeek V3.2 (DashScope)',
                              'provider': 'dashscope',
                              'family': 'deepseek',
                              'type': ['llm'],
                              'concurrency': 10,
                              'price_per_1k_input_token': 0.002,
                              'price_per_1k_output_token': 0.008},
            'qwen3.6-plus': {'name': 'Qwen 3.6 Plus',
                             'provider': 'dashscope',
                             'family': 'qwen',
                             'type': ['vlm'],
                             'concurrency': 10,
                             'price_per_1k_input_token': 0.0008,
                             'price_per_1k_output_token': 0.002},
            # ---- 语音合成（TTS，按 元/千字符 计价；单价以厂商官方页面为准） ----
            'cosyvoice-v2': {'name': 'CosyVoice v2（阿里语音）',
                             'provider': 'dashscope',
                             'type': ['tts'],
                             'concurrency': 10,
                             'price_per_1k_char': 0.2,
                             'price_text': '约 ¥2 / 万字符'},
            'cosyvoice-v1': {'name': 'CosyVoice v1（阿里语音）',
                             'provider': 'dashscope',
                             'type': ['tts'],
                             'concurrency': 10,
                             'price_per_1k_char': 0.2,
                             'price_text': '约 ¥2 / 万字符'},
            'speech-02-hd': {'name': 'MiniMax Speech 02 HD',
                             'provider': 'minimax',
                             'type': ['tts'],
                             'concurrency': 10,
                             'price_per_1k_char': 0.65,
                             'price_text': '约 ¥6.5 / 万字符'},
            'speech-02-turbo': {'name': 'MiniMax Speech 02 Turbo',
                                'provider': 'minimax',
                                'type': ['tts'],
                                'concurrency': 10,
                                'price_per_1k_char': 0.5,
                                'price_text': '约 ¥5 / 万字符'},
            'speech-2.5-hd-preview': {'name': 'MiniMax Speech 2.5 HD（预览）',
                                      'provider': 'minimax',
                                      'type': ['tts'],
                                      'concurrency': 10,
                                      'price_per_1k_char': 0.65,
                                      'price_text': '约 ¥6.5 / 万字符'},
            'speech-2.5-turbo-preview': {'name': 'MiniMax Speech 2.5 Turbo（预览）',
                                         'provider': 'minimax',
                                         'type': ['tts'],
                                         'concurrency': 10,
                                         'price_per_1k_char': 0.5,
                                         'price_text': '约 ¥5 / 万字符'},
            'tts-1': {'name': 'OpenAI TTS-1',
                      'provider': 'openai',
                      'type': ['tts'],
                      'concurrency': 10,
                      'price_per_1k_char': 0.108,
                      'price_text': '约 $15 / 百万字符'},
            'qwen3.6-flash': {'name': 'Qwen 3.6 Flash',
                              'provider': 'dashscope',
                              'family': 'qwen',
                              'type': ['vlm'],
                              'concurrency': 10,
                              'price_per_1k_input_token': 0.0001,
                              'price_per_1k_output_token': 0.0001},
            'kimi-k2.6': {'name': 'Kimi K2.6',
                          'provider': 'dashscope',
                          'family': 'kimi',
                          'type': ['llm', 'vlm'],
                          'concurrency': 10,
                          'price_per_1k_input_token': 0.001,
                          'price_per_1k_output_token': 0.003},
            'gemini-2.5-flash': {'name': 'Gemini 2.5 Flash',
                                 'provider': 'gemini',
                                 'type': ['llm'],
                                 'concurrency': 10,
                                 'price_per_1k_input_token': 0.002,
                                 'price_per_1k_output_token': 0.01},
            'gemini-2.0-flash': {'name': 'Gemini 2.0 Flash',
                                 'provider': 'gemini',
                                 'type': ['llm', 'vlm'],
                                 'concurrency': 10,
                                 'price_per_1k_input_token': 0.002,
                                 'price_per_1k_output_token': 0.01},
            'gemini-2.5-flash-image': {'name': 'Gemini 2.5 Flash Image',
                                       'provider': 'gemini',
                                       'type': ['vlm'],
                                       'concurrency': 10,
                                       'price_per_1k_input_token': 0.002,
                                       'price_per_1k_output_token': 0.01},
            'gemini-3-flash-preview': {'name': 'Gemini 3 Flash Preview',
                                       'provider': 'gemini',
                                       'type': ['llm', 'vlm'],
                                       'concurrency': 10,
                                       'price_per_1k_input_token': 0.002,
                                       'price_per_1k_output_token': 0.01},
            'gemini-3.1-flash-image': {'name': 'Gemini 3.1 Flash Image',
                                       'provider': 'gemini',
                                       'type': ['t2i', 'i2i'],
                                       'concurrency': 5,
                                       'price_per_image': 0.2,
                                       'capabilities': {'ability_type': 'image_generation',
                                                        'ability_types': ['text_to_image',
                                                                          'image_to_image',
                                                                          'reference_image'],
                                                        'adapter_ability_types': ['text_to_image',
                                                                                  'image_to_image',
                                                                                  'reference_image'],
                                                        'input_modalities': ['text', 'image'],
                                                        'adapter_input_modalities': ['text', 'image'],
                                                        'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'wan2.7-image': {'name': 'Wan 2.7 Image',
                             'provider': 'dashscope',
                             'family': 'wan',
                             'type': ['t2i', 'i2i'],
                             'concurrency': 5,
                             'price_per_image': 0.2,
                             'capabilities': {'ability_type': 'image_generation',
                                              'ability_types': ['text_to_image', 'image_to_image', 'reference_image'],
                                              'adapter_ability_types': ['text_to_image',
                                                                        'image_to_image',
                                                                        'reference_image'],
                                              'input_modalities': ['text', 'image'],
                                              'adapter_input_modalities': ['text', 'image'],
                                              'api_contract_verified': True,
                                              'resolutions': ['720P', '1080P', '2K', '4K'],
                                              'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'wan2.7-image-pro': {'name': 'Wan 2.7 Image Pro',
                                 'provider': 'dashscope',
                                 'family': 'wan',
                                 'type': ['t2i', 'i2i'],
                                 'concurrency': 5,
                                 'price_per_image': 0.4,
                                 'capabilities': {'ability_type': 'image_generation',
                                                  'ability_types': ['text_to_image',
                                                                    'image_to_image',
                                                                    'reference_image',
                                                                    'high_quality'],
                                                  'adapter_ability_types': ['text_to_image',
                                                                            'image_to_image',
                                                                            'reference_image'],
                                                  'input_modalities': ['text', 'image'],
                                                  'adapter_input_modalities': ['text', 'image'],
                                                  'api_contract_verified': True,
                                                  'resolutions': ['720P', '1080P', '2K', '4K'],
                                                  'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'wan2.6-t2i': {'name': 'Wan 2.6 T2I',
                           'provider': 'dashscope',
                           'family': 'wan',
                           'type': ['t2i'],
                           'concurrency': 5,
                           'price_per_image': 0.2,
                           'capabilities': {'ability_type': 'image_generation',
                                            'ability_types': ['text_to_image'],
                                            'adapter_ability_types': ['text_to_image'],
                                            'input_modalities': ['text'],
                                            'adapter_input_modalities': ['text'],
                                            'api_contract_verified': True,
                                            'resolutions': ['720P', '1080P', '2K', '4K'],
                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'doubao-seedream-5-0-260128': {'name': 'Seedream 5.0',
                                           'provider': 'ark',
                                           'family': 'seedream',
                                           'type': ['t2i', 'i2i'],
                                           'concurrency': 10,
                                           'price_per_image': 0.22,
                                           'capabilities': {'ability_type': 'image_generation',
                                                            'ability_types': ['text_to_image',
                                                                              'image_to_image',
                                                                              'reference_image',
                                                                              'high_quality'],
                                                            'adapter_ability_types': ['text_to_image',
                                                                                      'image_to_image',
                                                                                      'reference_image'],
                                                            'input_modalities': ['text', 'image'],
                                                            'adapter_input_modalities': ['text', 'image'],
                                                            'api_contract_verified': True,
                                                            'resolutions': ['720P', '1080P', '2K', '4K'],
                                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'doubao-seedream-4-5-251128': {'name': 'Seedream 4.5',
                                           'provider': 'ark',
                                           'family': 'seedream',
                                           'type': ['t2i', 'i2i'],
                                           'concurrency': 10,
                                           'price_per_image': 0.25,
                                           'capabilities': {'ability_type': 'image_generation',
                                                            'ability_types': ['text_to_image',
                                                                              'image_to_image',
                                                                              'reference_image'],
                                                            'adapter_ability_types': ['text_to_image',
                                                                                      'image_to_image',
                                                                                      'reference_image'],
                                                            'input_modalities': ['text', 'image'],
                                                            'adapter_input_modalities': ['text', 'image'],
                                                            'api_contract_verified': True,
                                                            'resolutions': ['720P', '1080P', '2K', '4K'],
                                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'doubao-seedream-4-0-250828': {'name': 'Seedream 4.0',
                                           'provider': 'ark',
                                           'family': 'seedream',
                                           'type': ['t2i', 'i2i'],
                                           'concurrency': 10,
                                           'price_per_image': 0.2,
                                           'capabilities': {'ability_type': 'image_generation',
                                                            'ability_types': ['text_to_image',
                                                                              'image_to_image',
                                                                              'reference_image'],
                                                            'adapter_ability_types': ['text_to_image',
                                                                                      'image_to_image',
                                                                                      'reference_image'],
                                                            'input_modalities': ['text', 'image'],
                                                            'adapter_input_modalities': ['text', 'image'],
                                                            'api_contract_verified': True,
                                                            'resolutions': ['720P', '1080P', '2K', '4K'],
                                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4']}},
            'sora_image': {'name': 'Sora Image',
                           'provider': 'openai',
                           'type': ['t2i'],
                           'concurrency': 3,
                           'price_per_image': 1.45,
                           'capabilities': {'ability_type': 'image_generation',
                                            'ability_types': ['text_to_image'],
                                            'adapter_ability_types': ['text_to_image'],
                                            'input_modalities': ['text'],
                                            'adapter_input_modalities': ['text'],
                                            'api_contract_verified': True}},
            'gpt-image-2': {'name': 'GPT Image 2',
                            'provider': 'openai',
                            'type': ['t2i', 'i2i'],
                            'concurrency': 3,
                            'price_per_image': 1.09,
                            'capabilities': {'ability_type': 'image_generation',
                                             'ability_types': ['text_to_image', 'image_to_image', 'reference_image'],
                                             'adapter_ability_types': ['text_to_image',
                                                                       'image_to_image',
                                                                       'reference_image'],
                                             'input_modalities': ['text', 'image'],
                                             'adapter_input_modalities': ['text', 'image'],
                                             'api_contract_verified': True}},
            'wan2.6-i2v-flash': {'name': 'Wan 2.6 I2V Flash',
                                 'provider': 'dashscope',
                                 'family': 'wan',
                                 'type': ['video'],
                                 'concurrency': 5,
                                 'price_per_second': 0.6,
                                 'capabilities': {'ability_type': 'image_to_video',
                                                  'ability_types': ['first_frame_i2v',
                                                                    'audio_driven_i2v',
                                                                    'multi_shot',
                                                                    'fast_generation'],
                                                  'adapter_ability_types': ['first_frame_i2v'],
                                                  'input_modalities': ['text', 'image', 'audio'],
                                                  'adapter_input_modalities': ['text', 'image'],
                                                  'duration': {'min': 2, 'max': 15, 'integer': True, 'verified': True},
                                                  'resolutions': ['720P', '1080P'],
                                                  'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4'],
                                                  'api_contract_verified': True}},
            'wan2.7-i2v': {'name': 'Wan 2.7 I2V',
                           'provider': 'dashscope',
                           'family': 'wan',
                           'type': ['video'],
                           'concurrency': 5,
                           'price_per_second': 0.8,
                           'capabilities': {'ability_type': 'image_to_video',
                                            'ability_types': ['first_frame_i2v',
                                                              'start_end_frame_i2v',
                                                              'video_continuation',
                                                              'audio_driven_i2v',
                                                              'multi_shot'],
                                            'adapter_ability_types': ['first_frame_i2v',
                                                                      'start_end_frame_i2v',
                                                                      'audio_driven_i2v'],
                                            'input_modalities': ['text', 'image', 'audio', 'video'],
                                            'adapter_input_modalities': ['text', 'image'],
                                            'duration': {'min': 2, 'max': 15, 'integer': True, 'verified': True},
                                            'resolutions': ['720P', '1080P'],
                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4'],
                                            'api_contract_verified': True}},
            'happyhorse-1.0-i2v': {'name': 'Happy Horse 1.0 I2V',
                                   'provider': 'dashscope',
                                   'family': 'happyhorse',
                                   'type': ['video'],
                                   'concurrency': 5,
                                   'price_per_second': 1.0,
                                   'capabilities': {'ability_type': 'image_to_video',
                                                    'ability_types': ['first_frame_i2v', 'native_audio'],
                                                    'adapter_ability_types': ['first_frame_i2v', 'native_audio'],
                                                    'input_modalities': ['text', 'image'],
                                                    'adapter_input_modalities': ['text', 'image'],
                                                    'duration': {'min': 3,
                                                                 'max': 15,
                                                                 'integer': True,
                                                                 'verified': True},
                                                    'resolutions': ['720P', '1080P'],
                                                    'api_contract_verified': True}},
            'happyhorse-1.1-i2v': {'name': 'Happy Horse 1.1 I2V',
                                   'provider': 'dashscope',
                                   'family': 'happyhorse',
                                   'type': ['video'],
                                   'concurrency': 5,
                                   'price_per_second': 1.0,
                                   'capabilities': {'ability_type': 'image_to_video',
                                                    'ability_types': ['first_frame_i2v', 'native_audio'],
                                                    'adapter_ability_types': ['first_frame_i2v', 'native_audio'],
                                                    'input_modalities': ['text', 'image'],
                                                    'adapter_input_modalities': ['text', 'image'],
                                                    'duration': {'min': 3,
                                                                 'max': 15,
                                                                 'integer': True,
                                                                 'verified': True},
                                                    'resolutions': ['720P', '1080P'],
                                                    'api_contract_verified': True}},
            'kling-v3': {'name': 'Kling V3',
                         'provider': 'kling',
                         'type': ['video'],
                         'concurrency': 10,
                         'price_per_second': 1.0,
                         'capabilities': {'ability_type': 'image_to_video',
                                          'ability_types': ['text_to_video',
                                                            'image_to_video',
                                                            'start_end_frame_i2v',
                                                            'native_audio',
                                                            'multi_shot',
                                                            'element_reference'],
                                          'adapter_ability_types': ['first_frame_i2v', 'native_audio'],
                                          'input_modalities': ['text', 'image'],
                                          'adapter_input_modalities': ['text', 'image'],
                                          'duration': {'min': 3, 'max': 15, 'integer': True, 'verified': True},
                                          'resolutions': ['720P', '1080P'],
                                          'api_contract_verified': True}},
            'kling-v2-6': {'name': 'Kling V2.6',
                           'provider': 'kling',
                           'type': ['video'],
                           'concurrency': 10,
                           'price_per_second': 0.5,
                           'capabilities': {'ability_type': 'image_to_video',
                                            'ability_types': ['text_to_video',
                                                              'image_to_video',
                                                              'start_end_frame_i2v',
                                                              'native_audio'],
                                            'adapter_ability_types': ['first_frame_i2v', 'native_audio'],
                                            'input_modalities': ['text', 'image'],
                                            'adapter_input_modalities': ['text', 'image'],
                                            'duration': {'min': 5, 'max': 10, 'integer': True, 'values': [5, 10], 'verified': True},
                                            'api_contract_verified': True}},
            'kling-v2-5-turbo': {'name': 'Kling V2.5 Turbo',
                                 'provider': 'kling',
                                 'type': ['video'],
                                 'concurrency': 10,
                                 'price_per_second': 0.3,
                                 'capabilities': {'ability_type': 'image_to_video',
                                                  'ability_types': ['image_to_video'],
                                                  'adapter_ability_types': ['first_frame_i2v', 'native_audio'],
                                                  'input_modalities': ['text', 'image'],
                                                  'adapter_input_modalities': ['text', 'image'],
                                                  'duration': {'min': 5, 'max': 10, 'integer': True, 'values': [5, 10], 'verified': True},
                                                  'api_contract_verified': True}},
            'doubao-seedance-2-0-260128': {'name': 'Seedance 2.0',
                                           'provider': 'ark',
                                           'family': 'seedance',
                                           'type': ['video'],
                                           'concurrency': 10,
                                           'price_per_second': 0.5,
                                           'capabilities': {'ability_type': 'image_to_video',
                                                            'ability_types': ['text_to_video', 'image_to_video'],
                                                            'adapter_ability_types': ['first_frame_i2v',
                                                                                      'native_audio'],
                                                            'input_modalities': ['text', 'image'],
                                                            'adapter_input_modalities': ['text', 'image'],
                                                            'duration': {'min': 2,
                                                                         'max': 12,
                                                                         'integer': True,
                                                                         'verified': True},
                                                            'resolutions': ['720p', '1080p'],
                                                            'ratios': ['16:9',
                                                                       '4:3',
                                                                       '1:1',
                                                                       '3:4',
                                                                       '9:16',
                                                                       '21:9',
                                                                       'adaptive'],
                                                            'api_contract_verified': True}},
            'doubao-seedance-2-0-fast-260128': {'name': 'Seedance 2.0 Fast',
                                                'provider': 'ark',
                                                'family': 'seedance',
                                                'type': ['video'],
                                                'concurrency': 10,
                                                'price_per_second': 0.3,
                                                'capabilities': {'ability_type': 'image_to_video',
                                                                 'ability_types': ['text_to_video',
                                                                                   'image_to_video',
                                                                                   'fast_generation'],
                                                                 'adapter_ability_types': ['first_frame_i2v',
                                                                                           'native_audio'],
                                                                 'input_modalities': ['text', 'image'],
                                                                 'adapter_input_modalities': ['text', 'image'],
                                                                 'duration': {'min': 2,
                                                                              'max': 12,
                                                                              'integer': True,
                                                                              'verified': True},
                                                                 'resolutions': ['720p', '1080p'],
                                                                 'ratios': ['16:9',
                                                                            '4:3',
                                                                            '1:1',
                                                                            '3:4',
                                                                            '9:16',
                                                                            '21:9',
                                                                            'adaptive'],
                                                                 'api_contract_verified': True}},
            'doubao-seedance-2-0-mini-260615': {'name': 'Seedance 2.0 Mini',
                                                'provider': 'ark',
                                                'family': 'seedance',
                                                'type': ['video'],
                                                'concurrency': 10,
                                                'price_per_second': 0.2,
                                                'capabilities': {'ability_type': 'image_to_video',
                                                                 'ability_types': ['text_to_video',
                                                                                   'image_to_video',
                                                                                   'fast_generation'],
                                                                 'adapter_ability_types': ['first_frame_i2v',
                                                                                           'native_audio'],
                                                                 'input_modalities': ['text', 'image'],
                                                                 'adapter_input_modalities': ['text', 'image'],
                                                                 'duration': {'min': 2,
                                                                              'max': 12,
                                                                              'integer': True,
                                                                              'verified': True},
                                                                 'resolutions': ['720p', '1080p'],
                                                                 'ratios': ['16:9',
                                                                            '4:3',
                                                                            '1:1',
                                                                            '3:4',
                                                                            '9:16',
                                                                            '21:9',
                                                                            'adaptive'],
                                                                 'api_contract_verified': True}},
            'wan2.7-r2v': {'name': 'Wan 2.7 R2V',
                           'provider': 'dashscope',
                           'family': 'wan',
                           'type': ['video'],
                           'concurrency': 5,
                           'price_per_second': 0.8,
                           'capabilities': {'ability_type': 'reference_to_video',
                                            'ability_types': ['reference_to_video',
                                                              'digital_human',
                                                              'multi_character',
                                                              'native_audio',
                                                              'voice_reference',
                                                              'multi_shot'],
                                            'adapter_ability_types': ['reference_to_video',
                                                                      'digital_human',
                                                                      'voice_reference'],
                                            'input_modalities': ['text', 'image', 'audio', 'video'],
                                            'adapter_input_modalities': ['text', 'image', 'audio'],
                                            'duration': {'min': 2, 'max': 10, 'integer': True, 'verified': True},
                                            'resolutions': ['720P', '1080P'],
                                            'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4'],
                                            'api_contract_verified': True}},
            'wan2.7-videoedit': {'name': 'Wan 2.7 Video Edit',
                                 'provider': 'dashscope',
                                 'family': 'wan',
                                 'type': ['video'],
                                 'concurrency': 5,
                                 'price_per_second': 0.8,
                                 'capabilities': {'ability_type': 'video_editing',
                                                  'ability_types': ['video_editing',
                                                                    'action_transfer',
                                                                    'instruction_editing',
                                                                    'video_transfer'],
                                                  'adapter_ability_types': ['action_transfer', 'video_editing'],
                                                  'input_modalities': ['text', 'image', 'video'],
                                                  'adapter_input_modalities': ['text', 'image', 'video'],
                                                  'duration': {'min': 2, 'max': 10, 'integer': True, 'verified': True},
                                                  'resolutions': ['720P', '1080P'],
                                                  'ratios': ['16:9', '9:16', '1:1', '4:3', '3:4'],
                                                  'api_contract_verified': True}},
            'happyhorse-1.0-r2v': {'name': 'Happy Horse 1.0 R2V',
                                   'provider': 'dashscope',
                                   'family': 'happyhorse',
                                   'type': ['video'],
                                   'concurrency': 5,
                                   'price_per_second': 1.0,
                                   'capabilities': {'ability_type': 'reference_to_video',
                                                    'ability_types': ['reference_to_video',
                                                                      'digital_human',
                                                                      'multi_character',
                                                                      'native_audio',
                                                                      'multi_shot'],
                                                    'adapter_ability_types': ['reference_to_video', 'digital_human'],
                                                    'input_modalities': ['text', 'image'],
                                                    'adapter_input_modalities': ['text', 'image'],
                                                    'duration': {'min': 3,
                                                                 'max': 15,
                                                                 'integer': True,
                                                                 'verified': True},
                                                    'resolutions': ['720P', '1080P'],
                                                    'ratios': ['16:9', '9:16', '3:4', '4:3', '1:1'],
                                                    'api_contract_verified': True}},
            'happyhorse-1.1-r2v': {'name': 'Happy Horse 1.1 R2V',
                                   'provider': 'dashscope',
                                   'family': 'happyhorse',
                                   'type': ['video'],
                                   'concurrency': 5,
                                   'price_per_second': 1.0,
                                   'capabilities': {'ability_type': 'reference_to_video',
                                                    'ability_types': ['reference_to_video',
                                                                      'digital_human',
                                                                      'multi_character',
                                                                      'native_audio',
                                                                      'multi_shot'],
                                                    'adapter_ability_types': ['reference_to_video', 'digital_human'],
                                                    'input_modalities': ['text', 'image'],
                                                    'adapter_input_modalities': ['text', 'image'],
                                                    'duration': {'min': 3,
                                                                 'max': 15,
                                                                 'integer': True,
                                                                 'verified': True},
                                                    'resolutions': ['720P', '1080P'],
                                                    'ratios': ['16:9', '9:16', '3:4', '4:3', '1:1'],
                                                    'api_contract_verified': True}},
            'happyhorse-1.0-video-edit': {'name': 'Happy Horse 1.0 Video Edit',
                                          'provider': 'dashscope',
                                          'family': 'happyhorse',
                                          'type': ['video'],
                                          'concurrency': 5,
                                          'price_per_second': 1.0,
                                          'capabilities': {'ability_type': 'video_editing',
                                                           'ability_types': ['video_editing',
                                                                             'action_transfer',
                                                                             'instruction_editing',
                                                                             'native_audio'],
                                                           'adapter_ability_types': ['action_transfer',
                                                                                     'video_editing'],
                                                           'input_modalities': ['text', 'image', 'video'],
                                                           'adapter_input_modalities': ['text', 'image', 'video'],
                                                           'duration': {'min': 3,
                                                                        'max': 15,
                                                                        'integer': True,
                                                                        'verified': True},
                                                           'resolutions': ['720P', '1080P'],
                                                           'api_contract_verified': True}},
            'seedance-1-0-pro': {'name': 'Seedance 1.0 Pro',
                                 'provider': 'ark',
                                 'family': 'seedance',
                                 'type': ['video'],
                                 'concurrency': 10,
                                 'price_per_second': 0.5,
                                 'capabilities': {'ability_type': 'image_to_video',
                                                  'ability_types': [],
                                                  'adapter_ability_types': ['first_frame_i2v'],
                                                  'api_contract_verified': False}},
            'seedance-1-0-lite': {'name': 'Seedance 1.0 Lite',
                                  'provider': 'ark',
                                  'family': 'seedance',
                                  'type': ['video'],
                                  'concurrency': 10,
                                  'price_per_second': 0.3,
                                  'capabilities': {'ability_type': 'image_to_video',
                                                   'ability_types': [],
                                                   'adapter_ability_types': ['first_frame_i2v'],
                                                   'api_contract_verified': False}}}}


def _runninghub_resolutions(params: dict) -> list:
    """从目录 params 里尽量取出可选分辨率，采集不到时退回常见档位。"""
    raw = (params or {}).get("resolution")
    if isinstance(raw, dict):
        candidates = list(raw.get("values") or raw.keys())
    elif isinstance(raw, (list, tuple, set)):
        candidates = list(raw)
    else:
        candidates = []
    resolutions = []
    for candidate in candidates:
        text = str(candidate).strip().lower()
        if not text or text in {"string", "integer", "number", "boolean", "array"}:
            continue
        if text not in resolutions:
            resolutions.append(text)
    return resolutions or ["720p", "1080p"]


def _runninghub_duration(params: dict) -> dict:
    """目录里 duration 通常只记录了参数类型，推断不出范围就留空交给前端兜底。"""
    raw = (params or {}).get("duration")
    if isinstance(raw, dict):
        candidates = list(raw.get("values") or raw.keys())
    elif isinstance(raw, (list, tuple, set)):
        candidates = list(raw)
    else:
        candidates = []
    seconds = []
    for candidate in candidates:
        try:
            seconds.append(float(candidate))
        except (TypeError, ValueError):
            continue
    if not seconds:
        return {}
    return {"min": int(min(seconds)), "max": int(max(seconds)), "integer": True}


def _runninghub_pricing_note(entry: dict) -> str:
    """说明该模型的计价口径，前端据此展示预估费用。"""
    unit = entry.get("price_unit")
    if unit == "second":
        note = str(entry.get("price_unit_note") or "").strip()
        return f"RunningHub 按秒计价（{note}）" if note else "RunningHub 官方页面按秒计价"
    if unit == "video":
        return "RunningHub 按条计价，已按每次生成 1 条计"
    if unit == "per_1k_chars":
        return "RunningHub 按输入字符计价，无法折算为整条视频费用"
    return "未采集到价格，以官方页面为准"


def _register_latest_models() -> None:
    """注册 2026-12 官方最新模型元数据（与前端 constants.ts 预设保持同步）。"""
    models = MODEL_CONFIG["models"]
    image_caps = {
        "ability_type": "image_generation",
        "ability_types": ["text_to_image", "image_to_image", "reference_image"],
        "adapter_ability_types": ["text_to_image", "image_to_image", "reference_image"],
        "input_modalities": ["text", "image"],
        "adapter_input_modalities": ["text", "image"],
        "api_contract_verified": True,
        "resolutions": ["720P", "1080P", "2K", "4K"],
        "ratios": ["16:9", "9:16", "1:1", "4:3", "3:4"],
    }
    seedream_caps = deepcopy(image_caps)
    seedream_caps["ability_types"] = [
        "text_to_image", "image_to_image", "reference_image", "high_quality",
    ]
    video_caps = {
        "ability_type": "image_to_video",
        "ability_types": ["text_to_video", "image_to_video"],
        "adapter_ability_types": ["first_frame_i2v", "native_audio"],
        "input_modalities": ["text", "image"],
        "adapter_input_modalities": ["text", "image"],
        "duration": {"min": 2, "max": 12, "integer": True, "verified": True},
        "resolutions": ["720p", "1080p"],
        "ratios": ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"],
        "api_contract_verified": True,
    }
    fast_video_caps = deepcopy(video_caps)
    fast_video_caps["ability_types"] = [
        "text_to_video", "image_to_video", "fast_generation",
    ]

    latest: dict[str, Any] = {
        # ---- 文本 / 多模态 LLM ----
        "deepseek-flash": {
            "name": "DeepSeek V4.1 Flash", "provider": "deepseek",
            "type": ["llm"], "concurrency": 10,
            "price_per_1k_input_token": 0.001, "price_per_1k_output_token": 0.004,
        },
        "deepseek-v4.1-flash-1214": {
            "name": "DeepSeek V4.1 Flash (1214)", "provider": "deepseek",
            "type": ["llm"], "concurrency": 10,
            "price_per_1k_input_token": 0.001, "price_per_1k_output_token": 0.004,
        },
        "qwen4-max": {
            "name": "Qwen 4 Max", "provider": "dashscope", "family": "qwen",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.006, "price_per_1k_output_token": 0.024,
        },
        "qwen4-35b-a3b": {
            "name": "Qwen 4 35B A3B", "provider": "dashscope", "family": "qwen",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0005, "price_per_1k_output_token": 0.002,
        },
        "qwen3.8-max": {
            "name": "Qwen 3.8 Max", "provider": "dashscope", "family": "qwen",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.006, "price_per_1k_output_token": 0.024,
        },
        "qwen3.8-flash": {
            "name": "Qwen 3.8 Flash", "provider": "dashscope", "family": "qwen",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0001, "price_per_1k_output_token": 0.0001,
        },
        "qwen3.8-27b": {
            "name": "Qwen 3.8 27B", "provider": "dashscope", "family": "qwen",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0008, "price_per_1k_output_token": 0.002,
        },
        "kimi-k3.1-pro": {
            "name": "Kimi K3.1 Pro", "provider": "dashscope", "family": "kimi",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.001, "price_per_1k_output_token": 0.003,
        },
        "kimi-k3.1-pro-highspeed": {
            "name": "Kimi K3.1 Pro Highspeed", "provider": "kimi", "family": "kimi",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.002, "price_per_1k_output_token": 0.006,
        },
        "kimi-k3": {
            "name": "Kimi K3", "provider": "kimi", "family": "kimi",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.001, "price_per_1k_output_token": 0.003,
        },
        "gpt-5.5": {
            "name": "GPT-5.5", "provider": "openai",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.005, "price_per_1k_output_token": 0.03,
        },
        "gpt-5.4-mini": {
            "name": "GPT-5.4 Mini", "provider": "openai",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.00075, "price_per_1k_output_token": 0.0045,
        },
        "gemini-4-argon": {
            "name": "Gemini 4 Argon", "provider": "gemini",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.002, "price_per_1k_output_token": 0.01,
        },
        "doubao-seed-evolving": {
            "name": "豆包 Seed Evolving", "provider": "ark",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0008, "price_per_1k_output_token": 0.002,
        },
        "doubao-seed-2-2-turbo-261215": {
            "name": "豆包 Seed 2.2 Turbo", "provider": "ark",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0003, "price_per_1k_output_token": 0.0006,
        },
        "doubao-seed-2-1-pro-260915": {
            "name": "豆包 Seed 2.1 Pro", "provider": "ark",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0008, "price_per_1k_output_token": 0.002,
        },
        "doubao-seed-2-0-lite-260428": {
            "name": "豆包 Seed 2.0 Lite", "provider": "ark",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0003, "price_per_1k_output_token": 0.0006,
        },
        "doubao-seed-2-0-mini-260428": {
            "name": "豆包 Seed 2.0 Mini", "provider": "ark",
            "type": ["llm", "vlm"], "concurrency": 10,
            "price_per_1k_input_token": 0.0001, "price_per_1k_output_token": 0.0002,
        },
        "hy4": {
            "name": "腾讯混元 Hy4", "provider": "hunyuan",
            "type": ["llm", "vlm"], "concurrency": 5,
            "price_per_1k_input_token": 0.001, "price_per_1k_output_token": 0.002,
        },
        # ---- 图像 ----
        "doubao-seedream-5-5-261028": {
            "name": "Seedream 5.5", "provider": "ark", "family": "seedream",
            "type": ["t2i", "i2i"], "concurrency": 10,
            "price_per_image": 0.28, "capabilities": seedream_caps,
        },
        "doubao-seedream-5-0-pro-260628": {
            "name": "Seedream 5.0 Pro", "provider": "ark", "family": "seedream",
            "type": ["t2i", "i2i"], "concurrency": 10,
            "price_per_image": 0.3, "capabilities": deepcopy(seedream_caps),
        },
        "doubao-seedream-5-0-flash-260915": {
            "name": "Seedream 5.0 Flash", "provider": "ark", "family": "seedream",
            "type": ["t2i", "i2i"], "concurrency": 10,
            "price_per_image": 0.15, "capabilities": deepcopy(seedream_caps),
        },
        "qwen-image-3.0-pro": {
            "name": "Qwen Image 3.0 Pro", "provider": "dashscope", "family": "qwen",
            "type": ["t2i", "i2i"], "concurrency": 5,
            "price_per_image": 0.3, "capabilities": deepcopy(image_caps),
        },
        "qwen-image-3.0": {
            "name": "Qwen Image 3.0", "provider": "dashscope", "family": "qwen",
            "type": ["t2i", "i2i"], "concurrency": 5,
            "price_per_image": 0.2, "capabilities": deepcopy(image_caps),
        },
        "hy-image-v3.5-preview": {
            "name": "混元图像 3.5（预览）", "provider": "hunyuan",
            "type": ["t2i", "i2i"], "concurrency": 3,
            "price_per_image": 0.2, "capabilities": deepcopy(image_caps),
        },
        # ---- 视频 ----
        "doubao-seedance-2-5-260628": {
            "name": "Seedance 2.5", "provider": "ark", "family": "seedance",
            "type": ["video"], "concurrency": 10,
            "price_per_second": 0.6, "capabilities": video_caps,
        },
        "doubao-seedance-2-5-flash-261115": {
            "name": "Seedance 2.5 Flash", "provider": "ark", "family": "seedance",
            "type": ["video"], "concurrency": 10,
            "price_per_second": 0.35, "capabilities": fast_video_caps,
        },
        # ---- 语音合成 ----
        "speech-2.8-hd": {
            "name": "MiniMax Speech 2.8 HD", "provider": "minimax",
            "type": ["tts"], "concurrency": 10,
            "price_per_1k_char": 0.65, "price_text": "约 ¥6.5 / 万字符",
        },
        "speech-2.8-turbo": {
            "name": "MiniMax Speech 2.8 Turbo", "provider": "minimax",
            "type": ["tts"], "concurrency": 10,
            "price_per_1k_char": 0.5, "price_text": "约 ¥5 / 万字符",
        },
        "speech-2.6-turbo": {
            "name": "MiniMax Speech 2.6 Turbo", "provider": "minimax",
            "type": ["tts"], "concurrency": 10,
            "price_per_1k_char": 0.5, "price_text": "约 ¥5 / 万字符",
        },
        "mimo-v2.5-tts": {
            "name": "MiMo-V2.5-TTS（默认配音模型）", "provider": "mimo",
            "type": ["tts"], "concurrency": 5,
            "price_per_1k_char": 0, "price_text": "限时免费（¥0）",
        },
        "mimo-v2.5-tts-voicedesign": {
            "name": "MiMo-V2.5-TTS-VoiceDesign（文字设计音色）", "provider": "mimo",
            "type": ["tts"], "concurrency": 5,
            "price_per_1k_char": 0, "price_text": "限时免费（¥0）",
        },
        "mimo-v2.5-tts-voiceclone": {
            "name": "MiMo-V2.5-TTS-VoiceClone（克隆声音）", "provider": "mimo",
            "type": ["tts"], "concurrency": 5,
            "price_per_1k_char": 0, "price_text": "限时免费（¥0）",
        },
    }
    for model_id, meta in latest.items():
        models.setdefault(model_id, meta)


def _register_runninghub_models() -> None:
    """把内置 RunningHub 视频目录注册进 MODEL_CONFIG。

    key 使用 /openapi/v2/... 接口路径，这样 GET /api/cost/pricing?model=... 与
    runninghub_catalog.find_model() 用的是同一个标识。这批模型的 API 契约尚未
    逐个实测，api_contract_verified 一律为 False，避免进入「已验证精选列表」。
    """
    try:
        from models.runninghub_catalog import RUNNINGHUB_VIDEO_MODELS
    except ImportError:  # pragma: no cover - 兼容直接运行
        from runninghub_catalog import RUNNINGHUB_VIDEO_MODELS

    models = MODEL_CONFIG.setdefault("models", {})
    for entry in RUNNINGHUB_VIDEO_MODELS:
        model_id = str(entry.get("api") or entry.get("id") or "").strip()
        if not model_id:
            continue
        if entry.get("capability") == "reference-to-video":
            abilities = ["reference_to_video", "image_to_video"]
        else:
            abilities = ["image_to_video"]
        inputs = entry.get("inputs") or []
        modalities = ["text", "image"]
        if entry.get("supports_reference_video"):
            modalities.append("video")
        if "audioUrls" in inputs or entry.get("reference_audio"):
            modalities.append("audio")
        metadata = {
            "name": entry.get("name") or model_id,
            "provider": "runninghub",
            "type": ["video"],
            "concurrency": 1,
            "price_text": entry.get("price_text", ""),
            "pricing_note": _runninghub_pricing_note(entry),
            "capabilities": {
                "ability_type": "video_generation",
                "ability_types": abilities,
                "adapter_ability_types": abilities,
                "input_modalities": modalities,
                "adapter_input_modalities": modalities,
                "resolutions": _runninghub_resolutions(entry.get("params") or {}),
                "duration": _runninghub_duration(entry.get("params") or {}),
                "api_contract_verified": False,
            },
        }
        if entry.get("price_per_second"):
            metadata["price_per_second"] = float(entry["price_per_second"])
        if entry.get("price_per_video"):
            metadata["price_per_video"] = float(entry["price_per_video"])
        models.setdefault(model_id, metadata)


_register_runninghub_models()
_register_latest_models()


def load_model_config() -> dict[str, Any]:
    return MODEL_CONFIG


def get_model_config(model: str) -> dict[str, Any]:
    """Get metadata for one model, with a loose fallback for provider aliases."""
    models = MODEL_CONFIG.get("models", {})
    if model in models:
        return models[model]

    model_lower = model.lower()
    for key, value in models.items():
        # RunningHub 的 key 是 /openapi/v2/... 长路径，参与模糊匹配会误命中短模型名。
        if "/" in key:
            continue
        if key in model_lower or model_lower in key:
            return value

    return {
        "name": model,
        "provider": "unknown",
        "type": [],
        "concurrency": 3,
    }


def get_max_concurrency(model: str, enable_concurrency: bool = False) -> int:
    if not enable_concurrency:
        return 1
    return int(get_model_config(model).get("concurrency", 3))


def get_models_by_type(model_type: str) -> list[dict[str, Any]]:
    result = []
    for model_id, metadata in MODEL_CONFIG.get("models", {}).items():
        if model_type in (metadata.get("type") or []):
            result.append({"id": model_id, **metadata})
    return result


def model_type_capabilities(model_type: str, metadata: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Return normalized capability metadata for non-media model selectors."""
    metadata = metadata or {}
    if metadata.get("capabilities"):
        return deepcopy(metadata["capabilities"])
    if model_type == "llm":
        return {
            "ability_type": "text_generation",
            "ability_types": ["text_generation"],
            "adapter_ability_types": ["text_generation"],
            "input_modalities": ["text"],
            "adapter_input_modalities": ["text"],
            "api_contract_verified": bool(metadata.get("api_contract_verified", False)),
        }
    if model_type == "vlm":
        return {
            "ability_type": "vision_language",
            "ability_types": ["vision_language", "image_understanding"],
            "adapter_ability_types": ["vision_language", "image_understanding"],
            "input_modalities": ["text", "image"],
            "adapter_input_modalities": ["text", "image"],
            "api_contract_verified": bool(metadata.get("api_contract_verified", False)),
        }
    return media_capabilities(metadata.get("provider", ""), metadata.get("id", ""), "video" if model_type == "video" else "image")


def model_records(media_type: Optional[str] = None) -> list[dict[str, Any]]:
    records = []
    for model_id, metadata in MODEL_CONFIG.get("models", {}).items():
        resolved_media_type = _resolve_media_type(metadata.get("type") or [])
        if media_type and resolved_media_type != media_type:
            continue
        if resolved_media_type not in {"image", "video"}:
            continue
        records.append(_workflow_info(model_id, metadata, resolved_media_type))
    return records


def list_api_models(
    media_type: Optional[str] = None,
    required_adapter_abilities: Optional[list[str]] = None,
    verified_only: bool = False,
) -> list[dict[str, Any]]:
    records = model_records(media_type=media_type)
    required = set(required_adapter_abilities or [])
    if verified_only:
        records = [record for record in records if record.get("api_contract_verified", True)]
    if required:
        records = [record for record in records if required.intersection(model_ability_tags(record))]
    return records


def parse_api_model(model: str, media_type: str) -> tuple[str, str]:
    if model and model.startswith("api/"):
        _, provider, model_id = model.split("/", 2)
        return provider, model_id

    metadata = MODEL_CONFIG.get("models", {}).get(model)
    if metadata and _resolve_media_type(metadata.get("type") or []) == media_type:
        return metadata.get("provider", ""), model
    return "", model


def media_capabilities(provider: str, model: str, media_type: str) -> dict[str, Any]:
    metadata = MODEL_CONFIG.get("models", {}).get(model, {})
    capabilities = metadata.get("capabilities")
    if capabilities:
        return deepcopy(capabilities)
    if media_type == "image":
        return {
            "ability_type": "image_generation",
            "ability_types": ["text_to_image"],
            "adapter_ability_types": ["text_to_image"],
            "input_modalities": ["text"],
            "adapter_input_modalities": ["text"],
            "api_contract_verified": False,
        }
    return {
        "ability_type": "image_to_video",
        "ability_types": [],
        "adapter_ability_types": ["first_frame_i2v"],
        "input_modalities": ["text", "image"],
        "adapter_input_modalities": ["text", "image"],
        "api_contract_verified": False,
        "duration": {"min": 3, "max": 15, "integer": True, "verified": False},
    }


def video_capabilities(provider: str, model: str) -> dict[str, Any]:
    return media_capabilities(provider, model, "video")


def image_capabilities(provider: str, model: str) -> dict[str, Any]:
    return media_capabilities(provider, model, "image")


def model_ability_tags(record: dict[str, Any]) -> set[str]:
    tags = set(record.get("adapter_ability_types") or [])
    tags.update(record.get("ability_types") or [])
    if record.get("ability_type"):
        tags.add(record["ability_type"])
    tags.update(record.get("type") or [])
    return tags


def _workflow_info(model_id: str, metadata: dict[str, Any], media_type: str) -> dict[str, Any]:
    provider = metadata.get("provider", "")
    capabilities = media_capabilities(provider, model_id, media_type)
    return {
        "key": f"api/{provider}/{model_id}",
        "name": model_id,
        "display_name": f"{metadata.get('name') or model_id} - API {provider.title()}",
        "source": "api",
        "provider": provider,
        "family": metadata.get("family"),
        "model": model_id,
        "media_type": media_type,
        "type": metadata.get("type", []),
        "capabilities": capabilities,
        "ability_type": capabilities.get("ability_type"),
        "ability_types": capabilities.get("ability_types", []),
        "adapter_ability_types": capabilities.get("adapter_ability_types", []),
        "input_modalities": capabilities.get("input_modalities", []),
        "adapter_input_modalities": capabilities.get("adapter_input_modalities", []),
        "api_contract_verified": capabilities.get("api_contract_verified", False),
        "concurrency": metadata.get("concurrency"),
    }


def _resolve_media_type(types: list[str]) -> str:
    if "video" in types:
        return "video"
    if any(item in types for item in ("t2i", "i2i", "image")):
        return "image"
    return ""
