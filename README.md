[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

# 悦读译 · Thunderbird 邮件自动精排与大模型翻译

一款专为 Mozilla Thunderbird（128+ / 162+）设计的原生 MailExtension：

- **打开即自动精排**：自动识别纯文本、Outlook (`MsoNormal`)、Gmail、Apple Mail 等工作与学术邮件，一键重排为最佳阅读栏宽（60–75 字符），提供 **精简白纸 / 浮雕画布 / 书卷暖纸 / 静谧暗夜** 四套主题，同时保护富媒体营销邮件原有设计。
- **自定义反代大模型一键翻译中文**：支持 OpenAI 兼容与 Anthropic 兼容反代端点，支持拉取模型列表、连通性测试、本地 LRU 缓存、划词翻译，以及无框印刷级双语 / 仅中文 / 原文秒切。
- **支持 Thunderbird 原生自动更新**：通过本仓库 `updates.json` 与 GitHub Releases 实现扩展自动检查与静默升级。

> 所有反代 API 地址与 Key 仅保存在本机 Thunderbird 扩展本地存储中，不经过任何第三方服务器。
