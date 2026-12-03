# GitHub Immersive Review

为 GitHub PR 的 **Files changed** 提供沉浸式代码阅读。交互延续 [GitLab Immersive Review](https://github.com/gaolujie1989/gitlab-immersive-review)。

[安装用户脚本](https://github.com/gaolujie1989/github-immersive-review/releases/latest/download/github-review.user.js)。安装后打开 GitHub PR 的 **Files changed**，点击右下角 **沉浸阅读**。

- 四种模式：完整旧版、完整新版、合并 Diff、左右 Diff。
- 横屏目录树可收起、拖动调宽。窄屏文件抽屉可置顶或置底，可切换上一个或下一个文件。文件名单行显示。
- 支持字号、换行、行号、完整文件语法高亮及设置持久化。

## GitHub 页面兼容性

- 经典 Files changed 复用原生 Diff，保留其行内评论和文件操作。合并与左右布局切换通过 GitHub 的同页签 diff 参数刷新，脚本恢复沉浸状态。已有正在编辑的评论时可以在新页签查看。
- 新版页面在当前 DOM 无法读取原生 Diff 时，可使用 GitHub 公开 API 渲染公开 PR 的只读 Diff。只读视图受 GitHub 返回的 patch、API 限流和 1000 个文件上限约束，评论和评审操作请退出沉浸模式。
- 经典页面的完整文本来自登录会话下固定提交的 blob 页面，无需 Token。GitHub 没有明确提供两端提交、文本不完整或权限不足时会提示。私有 PR 的新版页面与 GitHub Enterprise Server 尚待实机验证。
- GitHub Actions 发布安装脚本和更新元数据。安装后可由脚本猫等用户脚本管理器检查更新。

## 本地开发

需要 Node.js 24 和 pnpm 11。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

推送与 package.json 同版本的正式标签触发发布。也可从已合并到 main 的提交创建 release/vX.Y.Z，由 Actions 创建版本标签。
