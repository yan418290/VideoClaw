# -*- coding: utf-8 -*-
"""产品宣传片 huashu-motion 模板工程的结构自检（不调 LLM、不渲染）。"""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pipelines import product_promo as pp


def _storyboard(duration=12, image_count=0):
    raw = pp._fallback_storyboard({"product_name": "测试产品", "cta": "免费试用"}, duration)
    return pp._normalize_storyboard(raw, {"product_name": "测试产品"}, duration, image_count)


def test_music_product_mapping():
    sb = _storyboard()
    sb["music"] = "game"
    assert pp._resolve_om_product(sb, {}) == "game"
    sb["music"] = "tech-house"  # 旧曲库提示词兼容
    assert pp._resolve_om_product(sb, {}) == "devtool"
    sb["music"] = "不存在的方向"
    assert pp._resolve_om_product(sb, {"product_description": "国风茶饮品牌"}) == "guofeng"
    assert pp._resolve_om_product(sb, {}) == "devtool"


def test_voice_field_and_tts_config():
    raw = pp._fallback_storyboard({"product_name": "测试产品", "cta": "免费试用"}, 12)
    sb = pp._normalize_storyboard(raw, {"product_name": "测试产品"}, 12, 0)
    assert all(shot["voice"] for shot in sb["shots"])
    cfg = pp._tts_config({})
    assert cfg["provider"] and 0.5 <= cfg["speed"] <= 2.0
    override = pp._tts_config({"tts_provider": "minimax", "tts_voice": "x", "tts_speed": 9})
    assert override["provider"] == "minimax" and override["voice"] == "x" and override["speed"] == 2.0


def test_skill_options_lists_templates_and_music():
    options = pp.skill_options()
    ids = [item["id"] for item in options["templates"]]
    assert ids == ["keynote-ui", "kinetic-type", "whiteboard", "vox-collage"]
    assert all(item["title"] and item["summary"] and item["best_for"] for item in options["templates"])
    music = {item["id"]: item for item in options["music"]}
    assert "warm-luminance" in music and "grand-reveal" in music
    assert len(music) >= 10
    assert all(item["label"] and item["name"] for item in music.values())


def test_resolve_template_priority():
    sb = _storyboard()
    assert pp._resolve_template(sb, {"template": "whiteboard", "product_description": "快节奏卡点"}) == "whiteboard"
    assert pp._resolve_template({**sb, "template": "kinetic-type"}, {}) == "kinetic-type"
    assert pp._resolve_template(sb, {"product_description": "用手绘白板讲清楚产品原理"}) == "whiteboard"
    assert pp._resolve_template(sb, {"product_description": "60s 宣传片，不要慢，要有冲击力"}) == "kinetic-type"
    assert pp._resolve_template(sb, {"product_description": "展示手机和电脑客户端界面截图"}) == "vox-collage"
    assert pp._resolve_template(sb, {"product_description": "面向开发者的 AI 助手"}) == "keynote-ui"


def test_template_specs_match_grammars_and_reuse_images():
    sb = _storyboard(image_count=2)
    shots = sb["shots"]
    total = sum(shot["duration"] for shot in shots)
    refs = ["assets/images/img_1.png", "assets/images/img_2.png"]
    build = lambda template_id: pp._build_template_spec(
        template_id, shots, refs, "#0b7285", "测试产品", sb, total,
    )

    keynote = build("keynote-ui")
    assert keynote["grammar"] == "t2_keynote_ui"
    assert keynote["data"]["accent"] == "#0b7285"
    assert [cue["kind"] for cue in keynote["cues"]] == ["title", "card", "card", "card"]
    cards = keynote["cues"][1:]
    assert cards[0]["image"] == "assets/images/img_1.png"
    assert cards[1]["image"] == "assets/images/img_2.png"
    assert "image" not in cards[2] and cards[2]["data"]["icon"]
    ats = [cue["at"] for cue in keynote["cues"]]
    assert ats == sorted(ats) and ats[0] == 0

    kinetic = build("kinetic-type")
    assert kinetic["grammar"] == "y5_kinetic_type"
    assert [cue["kind"] for cue in kinetic["cues"]] == ["title", "point", "point", "point"]
    assert [cue["data"]["label"] for cue in kinetic["cues"][1:]] == ["01", "02", "03"]
    assert len(kinetic["data"]["palette"]) == 4
    assert kinetic["data"]["palette"][1][0] == "#0b7285"

    whiteboard = build("whiteboard")
    assert whiteboard["grammar"] == "y3_whiteboard"
    kinds = [cue["kind"] for cue in whiteboard["cues"]]
    assert kinds.count("title") == 1 and kinds.count("point") == 3
    assert kinds.count("image") == 2 and kinds.count("draw") == 1
    highlight = next(cue for cue in whiteboard["cues"] if cue["kind"] == "highlight")
    assert highlight["data"] == {"index": 2, "style": "circle"}
    assert [cue["at"] for cue in whiteboard["cues"]] == sorted(cue["at"] for cue in whiteboard["cues"])

    vox = build("vox-collage")
    assert vox["grammar"] == "y2_vox"
    assert vox["cues"][0]["kind"] == "title" and vox["cues"][0]["text"] == sb["title"]
    assert [cue["kind"] for cue in vox["cues"][1:]] == ["image", "image", "point"]
    assert vox["cues"][1]["image"] == "assets/images/img_1.png"
    assert vox["cues"][2]["image"] == "assets/images/img_2.png"


def test_template_html_ratio_music_and_preview():
    skill = pp._find_om_skill()
    sb = _storyboard(image_count=2)
    shots = sb["shots"]
    total = sum(shot["duration"] for shot in shots)
    for template_id in pp.OM_TEMPLATES:
        spec = pp._build_template_spec(template_id, shots, [], "#0b7285", "测试产品", sb, total)
        html = pp._build_template_html(
            skill, template_id, spec, "9:16", "测试产品",
            music_decl={"product": "devtool", "seed": "测试产品"}, preview=True,
        )
        assert 'data-width="1080" data-height="1920"' in html
        assert 'width="1080"' in html and 'height="1920"' in html
        assert f'"grammar": "{spec["grammar"]}"' in html
        assert "window.__omConfig" in html and 'src="vendor/om-engine.js"' in html
        assert 'OM.music({"product": "devtool"' in html
        assert html.count("</body>") == 1


def test_preview_film_writes_project_and_returns_url(tmp_path, monkeypatch):
    monkeypatch.setattr(pp, "_preview_root", lambda: tmp_path)
    image = tmp_path / "product.png"
    image.write_bytes(b"\x89PNG\r\n\x1a\n")
    sb = _storyboard()
    url = pp.preview_film({
        "storyboard": sb,
        "product_name": "测试产品",
        "product_images": [str(image)],
        "template": "whiteboard",
        "ratio": "9:16",
        "duration": 12,
    })
    assert url.startswith("/code/result/_preview/") and url.endswith("/index.html")
    token = url.split("/")[-2]
    film_dir = tmp_path / token
    assert (film_dir / "index.html").exists()
    assert (film_dir / "vendor" / "om.js").exists()
    assert (film_dir / "vendor" / "om-engine.js").exists()
    assert (film_dir / "assets" / "images" / "img_1.png").exists()
    html = (film_dir / "index.html").read_text(encoding="utf-8")
    assert "window.__omConfig" in html
    assert '"grammar": "y3_whiteboard"' in html
    assert 'data-width="1080" data-height="1920"' in html
