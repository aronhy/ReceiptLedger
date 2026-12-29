# taptap

解锁 iPhone，轻敲两下背面，选「打开支付宝账单」就能看到交易列表。点开想记的那一笔，再敲两下，选「记当前账单」。核对金额、商户和分类，点「确认入账」才会保存。

微信刚付完款？点开「微信支付」通知里的「查看账单详情」，敲两下选「记当前账单」就行。要找以前的交易，选「打开微信」，再点「我 → 服务 → 钱包 → 账单」。微信暂时还得在 App 里打开账单。

**[在 iPhone 上安装](https://aronhy.github.io/ReceiptLedger/)**　·　[已装 taptap 脚本，直接添加菜单版](https://www.icloud.com/shortcuts/84906b1b266546809d33dcb6a19731ac)　·　[下载完整安装包](https://aronhy.github.io/ReceiptLedger/taptap-iPhone.zip)

**从旧版升级到 1.5**　请按第 2–4 步一起更新 Scriptable 脚本和快捷指令，把「轻点两下」改成「taptap」。如果装了桌面小组件，长按它，点「编辑小组件」，重新选择脚本 `taptap`。原有账本和设置文件继续使用，无需改名或迁移。

## 第一次使用

请用 iPhone 的 Safari 打开链接。如果在微信里打不开，请从右上角菜单选择在浏览器中打开。

1. 安装 [Scriptable](https://apps.apple.com/app/scriptable/id1405459188)，打开一次。确认手机上也有 [快捷指令](https://apps.apple.com/app/shortcuts/id915249334)。
2. 下载 [taptap.scriptable](https://aronhy.github.io/ReceiptLedger/taptap.scriptable)。在「文件」→「下载项」打开，点「Add to My Scripts」，保留原名 `taptap`。点脚本卡片运行一次，看到「taptap」首页就装好了。
3. 打开 [taptap](https://www.icloud.com/shortcuts/84906b1b266546809d33dcb6a19731ac)，点「添加快捷指令」。
4. 进入「设置」→「辅助功能」→「触控」→「轻点背面」→「轻点两下」，选「taptap」。[Apple 设置说明](https://support.apple.com/zh-cn/guide/iphone/iphaa57e7885/ios)

想试一次？用 iPhone 打开[咖啡示例账单](https://aronhy.github.io/ReceiptLedger/try.html)，用食指在背面苹果标志附近快速敲两下，选「记当前账单」，等菜单收起。如果提示要发给 Scriptable，可以选「允许一次」。看到核对页后点「取消」就不会保存。

## 其他用法

- **跳过菜单**　添加[直达版](https://www.icloud.com/shortcuts/385e2aec90d44671b4aab5f745ee787a)，在「轻点两下」里选蓝色的「taptap 直记」。这个版本每次触发都会直接截屏。

- **旧截图或小票**　添加 [taptap 相册](https://www.icloud.com/shortcuts/38d80f8cada24866aaba66076c22d89f)。在看板点「＋」→「扫当前账单」，从相册选一张图片。保留指令名称，方便看板调用。也可直接运行这条指令。
- **桌面小组件**　长按主屏幕空白处，添加 Scriptable 小组件，选择尺寸。长按小组件进入编辑，脚本选 `taptap`，点击动作交给脚本处理。刷新时间由 iOS 决定。小组件上会显示最近的商户和金额。

看板支持手动录入、修改、搜索和批量删除，也能查看月预算、分类和趋势。月费与分期只跟踪计划，不会重复生成交易。

## 常见问题

**怎么没看到支付宝账单？** 如果菜单里写着「打开支付宝」，说明还在用旧版。按第 2–4 步更新。新版选项是「打开支付宝账单」。如果只到了支付宝首页，点「我的 → 账单」也能找到交易列表。

**下载后找不到脚本？** 在「文件」里长按文档，尝试共享给 Scriptable。也可以在 Scriptable 新建名为 `taptap` 的脚本，粘贴 [完整源码](taptap.js) 并运行。若启用了 iCloud 云盘，也可以把 [taptap.js](https://github.com/aronhy/ReceiptLedger/releases/latest/download/taptap.js) 放入 iCloud 云盘的 Scriptable 文件夹。几种安装方法选一种即可。

**iCloud 链接打不开？** 下载上方安装包，在「文件」中轻点解压，打开 `taptap.shortcut` 并确认添加。设备不支持轻点背面时，使用相册版。

**为什么金额会识别错？** 每次只展示一笔交易，尽量保留实付金额、时间和交易单号。识别结果可以手动改。有相同交易单号会跳过，未读到单号时需自行检查是否重复。

## 数据与隐私

- 选「打开微信」或「打开支付宝账单」时，快捷指令不会截屏或读取交易记录。选「记当前账单」后，系统等一秒让菜单收起，再截屏并运行「从图像中提取文本」。它会读取整张截屏或所选照片，把文字经 URL 编码后传给本机 Scriptable。请避免把通知等无关信息截进来。脚本不调用第三方 OCR 服务，不接入支付账户，不在后台监听交易。
- 账本只保存核对后的字段，包含商户、金额和交易单号等。优先使用 Scriptable 的 iCloud 目录，初始化不可用时回退本机。启用 iCloud 后，文件可能同步到同一 Apple 账户的其他设备。
- `receipt_ledger_v1.json` 是明文账本，`receipt_ledger_settings_v1.json` 保存预算、分类和固定支出，`receipt_inbox.txt` 是可选的文本收件箱。备份请妥善保管。反馈问题时请用虚构数据，不要上传真实账单、截图或以上文件。

## 开发

运行时只需要 [taptap.js](taptap.js) 和对应快捷指令。[shortcuts](shortcuts/) 包含 1.5 版的三条快捷指令，分别是菜单版 `taptap`、直达版 `taptap 直记` 和相册版 `taptap 相册`。可读的操作定义见 [构建脚本](tools/build_shortcuts.py)。菜单版自带完整识别步骤，无需另装直达版。识别时先截屏或单选照片，再提取文本、URL 编码，最后打开 `scriptable:///run/taptap?ocr=...`。

```sh
node --test tests/*.test.cjs
python3 -m unittest discover -s tests
python3 tools/build_shortcuts.py
python3 tools/package.py
```

测试使用 Node.js 18 或更新版本和虚构账单。Python 3 工具只用标准库，默认在 `dist/unsigned/` 生成未签名的指令。加上 `--menu-only` 只构建菜单版。打包工具使用仓库中已签名的三条指令，输出 `.scriptable` 和 ZIP 到 `dist/`。发布新版本时运行 `python3 tools/package.py --site`，同步更新安装页的同域下载文件，避免链接被 GitHub App 接管。

在 Mac 上运行 `python3 tools/build_shortcuts.py --sign` 会调用系统的 `shortcuts sign --mode anyone`，将指令副本交给 Apple 校验，并把签名结果保存到 `dist/`。请核对后再更新仓库中的文件和 iCloud 链接。[Apple 签名说明](https://support.apple.com/zh-cn/guide/shortcuts-mac/apd455c82f02/mac)

[MIT 许可证](LICENSE) · aronhy
