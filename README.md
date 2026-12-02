# 词闪 TermFlash

**划一下，懂了。** 词闪是免费的开源中文术语词典和桌面 Chrome 划词扩展。它用中文解释英文缩写、软件名称和技术名词，并附上例子与参考来源。

**[打开词闪](https://hohoweiyao-cmyk.github.io/termflash/)** · **[下载 Chrome 扩展](https://github.com/hohoweiyao-cmyk/termflash/releases/latest)** · **[贡献词条](https://github.com/hohoweiyao-cmyk/termflash-dictionary)**

## 能做什么

| 使用方式 | 功能 | 需要准备 |
| --- | --- | --- |
| 在线词典 | 搜索、按分类浏览、切换多种词义、查看例句及来源 | 打开网页即可。查词在浏览器内完成，无需账号或 API Key |
| Chrome 扩展 | 在 X 或已授权的网页上划词。常用词可离线查，支持本地词义排序与英语发音 | 桌面 Chrome。发音可用性取决于系统安装的本机英语语音 |
| 自建服务 | 把词典、扩展接口和内容管理部署到自己电脑或服务器。可选接入 AI 解释英文及中英混排选区 | Node.js 24 或 Docker。公共 AI 默认关闭，启用时使用你自己的服务配置 |

种子词库收录 120 个术语、121 条带来源的中文释义，覆盖 AI、软件开发、网络、账号安全和 X 常见用语。可以先查 [Token](https://hohoweiyao-cmyk.github.io/termflash/#/search?q=Token) 看「词元」和「访问令牌」两种解释，也可以试试 RAG、Passkey 或 TL;DR。

## 安装 Chrome 扩展

1. 从 [最新 Release](https://github.com/hohoweiyao-cmyk/termflash/releases/latest) 下载 `TermFlash-Chrome-0.5.1.zip` 并解压。
2. 在桌面 Chrome 打开 `chrome://extensions`，开启「开发者模式」。
3. 选择「加载已解压的扩展程序」，选中包含 `manifest.json` 的文件夹。
4. 刷新 X 网页，选中 Token 或 API。要在其他网站使用，可点击词闪图标，选择「在此网站启用」。

内置词库安装后即可离线使用。这个发布包采用本地加载方式，尚未上架 Chrome Web Store。X 的手机 App 无法加载桌面扩展。原生测试范围见 [三平台兼容性检查](https://github.com/hohoweiyao-cmyk/termflash/actions/workflows/compatibility.yml)。

## 自建网站和扩展后端

Windows、Linux 和 macOS 使用相同的 Node.js 命令。

```text
npm ci
npm run build
npm start
```

打开 `http://127.0.0.1:5197/`。默认带种子词库。内容管理在 `/admin`，初始本机管理员密码存于 `data/admin-password.txt`。运行参数见 [配置示例](.env.example)。扩展的默认服务地址与此一致。

Linux 或 Docker Desktop 也可在源码目录运行：

```text
docker build -t termflash .
docker run --rm -p 127.0.0.1:5197:5197 termflash
```

长期自建请为 `/app/data` 配置持久卷。公共域名部署需设置实际 `APP_ORIGIN`、HTTPS 和代理限流。只构建可发布到 GitHub Pages 的在线词典可运行 `npm run build:pages`，输出目录为 `dist/pages`。

## 词库、隐私与许可

- 新词或修订请向 [独立词库](https://github.com/hohoweiyao-cmyk/termflash-dictionary) 提交 Pull Request，并附可核验来源。产品包固定使用已验收的词库快照。
- 常规查词和当次 AI 回答不会写入词库。扩展只有在使用者主动确认时才附带选区附近的正文。详见 [隐私说明](PRIVACY.md)。
- 软件与文档采用 [MIT](LICENSE)。内置原创词条采用 [CC BY 4.0](dictionary/LICENSE.md)。安全问题请参阅 [报告入口](SECURITY.md)。
