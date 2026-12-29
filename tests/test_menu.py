"""检查菜单分支，避免打开 App 时也截屏。"""

import unittest

from tools.build_shortcuts import SCRIPT_URL, build_menu


class MenuTest(unittest.TestCase):
    def setUp(self):
        actions = build_menu()["WFWorkflowActions"]
        self.kinds = [a["WFWorkflowActionIdentifier"].split(".")[-1] for a in actions]
        self.params = [a["WFWorkflowActionParameters"] for a in actions]

    def test_menu(self):
        self.assertEqual(self.kinds, [
            "choosefrommenu", "choosefrommenu", "openapp", "choosefrommenu", "openapp",
            "choosefrommenu", "delay", "takescreenshot", "extracttextfromimage",
            "urlencode", "openurl", "choosefrommenu",
        ])
        menu = [p for k, p in zip(self.kinds, self.params) if k == "choosefrommenu"]
        self.assertEqual(len({p["GroupingIdentifier"] for p in menu}), 1)
        self.assertEqual([p["WFControlFlowMode"] for p in menu], [0, 1, 1, 1, 2])
        titles = ["打开微信", "打开支付宝", "记当前账单"]
        self.assertEqual(menu[0]["WFMenuItems"], titles)
        self.assertEqual([p["WFMenuItemTitle"] for p in menu[1:-1]], titles)

    def test_apps(self):
        for index, name, app in [(2, "微信", "com.tencent.xin"), (4, "支付宝", "com.alipay.iphoneclient")]:
            action = self.params[index]
            self.assertEqual(action["WFAppIdentifier"], app)
            self.assertEqual(action["WFSelectedApp"], {"Name": name, "BundleIdentifier": app})

    def test_receipt(self):
        p = self.params
        self.assertEqual(len({a["UUID"] for a in p}), len(p))
        self.assertEqual(p[6]["WFDelayTime"], 1)
        self.assertEqual(p[8]["WFImage"]["Value"]["OutputUUID"], p[7]["UUID"])
        self.assertEqual(p[9]["WFEncodeMode"], "Encode")
        for index, prefix in [(9, ""), (10, SCRIPT_URL)]:
            token = p[index]["WFInput"]["Value"]
            self.assertEqual(token["string"], prefix + "\ufffc")
            variable = token["attachmentsByRange"][f"{{{len(prefix)}, 1}}"]
            self.assertEqual(variable["OutputUUID"], p[index - 1]["UUID"])


if __name__ == "__main__":
    unittest.main()
