# 词闪种子词库 · TermFlash Dictionary

这里维护词闪免费英文术语词库。1.0.0 含 12 条原创中文释义，包括 API、Token、LLM、RAG、MCP 和 Docker。每条均带可核验的来源。

- [直接查词](https://hohoweiyao-cmyk.github.io/termflash/)
- [词闪应用与 Chrome 扩展](https://github.com/hohoweiyao-cmyk/termflash)
- [投稿说明](CONTRIBUTING.md)

`seed.json` 是随词闪发布的词库快照。每种含义单独保存，Token 等多义词使用不同的稳定 `slug`。可以通过 Pull Request 新增词条、补充来源或纠正释义。

```text
node check.mjs
```

维护者审核来源和文字后再合并贡献，并为更新后的快照增加版本。词闪发布包固定使用已验证快照，用户运行时无需连接词库仓库。

原创词条使用 [CC BY 4.0](LICENSE.md)。校验脚本使用 [MIT](LICENSE-CODE)。
