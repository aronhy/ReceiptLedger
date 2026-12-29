#!/usr/bin/env python3
"""生成 ReceiptLedger 快捷指令。默认只在本地生成未签名文件。"""

import argparse
import plistlib
import shutil
import subprocess
import uuid
from pathlib import Path

SCRIPT_URL = "scriptable:///run/ReceiptLedger?ocr="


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=Path("dist"), help="输出目录，默认为 dist")
    parser.add_argument("--sign", action="store_true", help="在 macOS 上将指令提交给 Apple 校验并公开签名")
    args = parser.parse_args()
    if args.sign and not shutil.which("shortcuts"):
        parser.error("--sign 需要 macOS 自带的 shortcuts 命令")

    unsigned = args.out_dir / "unsigned"
    unsigned.mkdir(parents=True, exist_ok=True)
    workflows = [
        build("扫账单记账", 431817727, "selectphoto", "Photos", WFSelectMultiplePhotos=False),
        build("敲两下记账", 463141887, "takescreenshot", "Screenshot"),
    ]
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
