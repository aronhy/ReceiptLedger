#!/usr/bin/env python3
"""生成 taptap 快捷指令。默认只在本地生成未签名文件。"""

import argparse
import plistlib
import shutil
import subprocess
import uuid
from pathlib import Path

SCRIPT_URL = "scriptable:///run/taptap?ocr="
BATCH_URL = "scriptable:///run/taptap?batch64="
PAGE_SEPARATOR = "\n--TAP2--\n"
PAGE_COUNT = 4
ALIPAY_BILLS = "alipays://platformapi/startapp?appId=20000003"
MENU_NAME = "taptap"
PHOTO_NAME = "taptap 相册"
DIRECT_NAME = "taptap 直记"
# 沿用原菜单的动作 ID，版本号仅用于区分安装名称。
MENU_ID_SEED = "敲两下记账（菜单版）"


def text_token(output, prefix=""):
    # 快捷指令用 UTF-16 代码单元标记变量在字符串中的位置。
    offset = len(prefix.encode("utf-16-le")) // 2
    return {
        "WFSerializationType": "WFTextTokenString",
        "Value": {
            "string": prefix + "\ufffc",
            "attachmentsByRange": {f"{{{offset}, 1}}": output},
        },
    }


def build(name, color, source, output_name, **options):
    actions = []

    def add(action, label, **params):
        # 固定动作 ID，使相同源码重复生成的未签名文件一致。
        uid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{SCRIPT_URL}{name}/{action}")).upper()
        actions.append({
            "WFWorkflowActionIdentifier": "is.workflow.actions." + action,
            "WFWorkflowActionParameters": dict(params, UUID=uid),
        })
        return {"Type": "ActionOutput", "OutputName": label, "OutputUUID": uid}

    image = add(source, output_name, **options)
    text = add(
        "extracttextfromimage", "Text from Image",
        WFImage={"WFSerializationType": "WFTextTokenAttachment", "Value": image},
    )
    encoded = add("urlencode", "URL Encoded Text", WFEncodeMode="Encode", WFInput=text_token(text))
    add("openurl", "URL", WFInput=text_token(encoded, SCRIPT_URL))

    return {
        "WFWorkflowName": name,
        "WFWorkflowClientVersion": "4018.0.4",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": color, "WFWorkflowIconGlyphNumber": 61440},
        "WFWorkflowTypes": [],
        "WFQuickActionSurfaces": [],
        "WFWorkflowInputContentItemClasses": ["WFImageContentItem"],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowImportQuestions": [],
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowActions": actions,
    }


def page_token(pages):
    """按截屏顺序放入同一段文本。末尾标记可让脚本拒收被截断的内容。"""
    value, variables = "TAP2_BEGIN\n", {}
    for index, page in enumerate(pages):
        if index:
            value += PAGE_SEPARATOR
        offset = len(value.encode("utf-16-le")) // 2
        variables[f"{{{offset}, 1}}"] = page
        value += "\ufffc"
    return {"WFSerializationType": "WFTextTokenString", "Value": {
        "string": value + "\nTAP2_END", "attachmentsByRange": variables,
    }}


def build_menu():
    """四个分支互斥，只有选择记账后才截屏。"""
    workflow = build(MENU_ID_SEED, 2071128575, "takescreenshot", "Screenshot")
    workflow["WFWorkflowName"] = MENU_NAME
    scan = workflow["WFWorkflowActions"]
    actions = []
    titles = ["打开微信", "打开支付宝账单", "记当前账单", "连续记账"]
    group = str(uuid.uuid5(uuid.NAMESPACE_URL, MENU_ID_SEED + "/menu")).upper()

    def add(action, label="", **params):
        uid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{group}/{len(actions)}")).upper()
        actions.append({
            "WFWorkflowActionIdentifier": "is.workflow.actions." + action,
            "WFWorkflowActionParameters": dict(params, UUID=uid),
        })
        return {"Type": "ActionOutput", "OutputName": label, "OutputUUID": uid}

    def menu(mode, **options):
        add("choosefrommenu", GroupingIdentifier=group, WFControlFlowMode=mode, **options)

    menu(0, WFMenuPrompt="要做什么？", WFMenuItems=titles)
    # 微信未提供直达个人账单的快捷操作，保留官方 App 入口。
    menu(1, WFMenuItemTitle=titles[0])
    add("openapp", WFAppIdentifier="com.tencent.xin",
        WFSelectedApp={"Name": "微信", "BundleIdentifier": "com.tencent.xin"})
    # 使用固定的账单列表地址，不向支付宝传入截图、金额或其他参数。
    menu(1, WFMenuItemTitle=titles[1])
    add("openurl", WFInput=ALIPAY_BILLS)
    menu(1, WFMenuItemTitle=titles[2])
    # 留时间让菜单收起，避免截到菜单本身。
    add("delay", WFDelayTime=1)
    actions.extend(scan)
    menu(1, WFMenuItemTitle=titles[3])
    # 先拍完再取字，避免识别耗时不一致，也不让核对页面挡住下一屏。
    shots = []
    for i in range(PAGE_COUNT):
        add("delay", WFDelayTime=4 if i else 2)
        shots.append(add("takescreenshot", "Screenshot"))
        if i + 1 < PAGE_COUNT:
            add("vibrate")
    pages = [add("extracttextfromimage", "Text from Image",
                 WFImage={"WFSerializationType": "WFTextTokenAttachment", "Value": image})
             for image in shots]
    # 多屏中文直接 URL 编码容易超过应用接收上限。先转为无换行 Base64，再编码查询参数。
    full = add("gettext", "Text", WFTextActionText=page_token(pages))
    packed = add("base64encode", "Base64 Encoded", WFEncodeMode="Encode",
                 WFBase64LineBreakMode="None", WFInput={"WFSerializationType": "WFTextTokenAttachment", "Value": full})
    encoded = add("urlencode", "URL Encoded Text", WFEncodeMode="Encode", WFInput=text_token(packed))
    # 先构造 URL 对象再打开，避免打开动作从长文本中只识别出半段地址。
    destination = add("url", "URL", WFURLActionURL=text_token(encoded, BATCH_URL))
    add("openurl", WFInput={"WFSerializationType": "WFTextTokenAttachment", "Value": destination})
    menu(2)
    workflow["WFWorkflowActions"] = actions
    return workflow


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=Path("dist"), help="输出目录，默认为 dist")
    parser.add_argument("--sign", action="store_true", help="在 macOS 上将指令提交给 Apple 校验并公开签名")
    parser.add_argument("--menu-only", action="store_true", help="只构建菜单版")
    args = parser.parse_args()
    if args.sign and not shutil.which("shortcuts"):
        parser.error("--sign 需要 macOS 自带的 shortcuts 命令")

    unsigned = args.out_dir / "unsigned"
    unsigned.mkdir(parents=True, exist_ok=True)
    workflows = [
        build(PHOTO_NAME, 431817727, "selectphoto", "Photos", WFSelectMultiplePhotos=False),
        build(DIRECT_NAME, 463141887, "takescreenshot", "Screenshot"),
    ]
    if args.menu_only:
        workflows.clear()
    workflows.append(build_menu())
    for workflow in workflows:
        path = unsigned / (workflow["WFWorkflowName"] + ".shortcut")
        path.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY, sort_keys=False))
        print(path)
        if args.sign:
            target = args.out_dir / path.name
            subprocess.run([
                "shortcuts", "sign", "--mode", "anyone",
                "--input", str(path), "--output", str(target),
            ], check=True)
            print(target)


if __name__ == "__main__":
    main()
