# 解线 · Untangle

一款空间益智游戏。拖动节点消除连线冲突，也可以自己设计棋盘，挑战更短的总线长。

[GitHub Pages 在线试玩](https://harrykane8816627373-cell.github.io/jiexian/) · [Pagelet 镜像](https://jiexian.pagelet.host/) · [求解原理](./SOLVER.md) · [性能对比](./SOLVER.md#八个用例的交替复测) · [自动测试](https://github.com/harrykane8816627373-cell/jiexian/actions/workflows/solver.yml)

## 本次更新

上次计时升高的 8 个用例，本次与 `e9a2738` 交替复测时中位耗时均下降。四个通道和边界带用例减少了 17%–48%。相切星盘能直接找到唯一可行的 180° 位置，耗时从 26.78 毫秒降到 0.12 毫秒。46 个扩展用例的求解结果全部保持一致。[查看逐题数据与复测方法](./SOLVER.md#八个用例的交替复测)

## 玩法

- **随机出题** — 选择简单、中等或困难，节点数可自定为 4–36。节点分布在棋盘内外，混合题每局都有固定点，星盘内圈可以有多个同轨节点。同样设置下，各机制的数量和起始状态会重新抽取。
- **自定义题** — 摆点、连线，用「机制」添加联动组、星盘、共享滑轨、固定点或禁行区。「求解这题」寻找零冲突布局。「打乱题目」可把已解布局变成带已知解的题。
- **接着编辑** — 试玩或求解后可以编辑当前布局，也可返回原题。节点在三个视图中的显示大小一致。
- **调整已有机制** — 在自定义题切到「移动」。拖实心手柄可平移禁行区、滑轨、星盘或联动组。拖空心手柄可改变禁行区半径或滑轨端点。拖星盘节点可单独改变它的轨道半径，按 Shift 拖动可保留原半径并旋转整组。固定点也可以在出题时拖动，试玩时会固定在新的位置。
- **最短总线长** — 在出题或试玩面板点击「最短总线长」。在保留所有机制和间距要求的前提下，尽量缩短每条连线的欧几里得长度之和，回放找到的布局，并显示当前最短线长、全局下界和还能缩短多少的上限。找到可行布局后可点「停止并播放当前解」。能够证明误差不超过 0.10 棋盘单位时会在结果中注明。此功能在 HTTP 或 HTTPS 页面使用。
- **实时总线长与线长挑战** — 棋盘工具栏实时显示所有线段的长度之和，单位为棋盘单位。随机题和自定义题试玩时可开启线长挑战。简单、中等、困难的目标是一份已验证短解长度的 130%、115%、100%，目标向上取到两位小数。零冲突并且达到线长目标才会通关。默认关闭，所选档位会保存在当前浏览器。
- **辅助解题与计时** — 提示演示一步。普通玩法中的一键求解优先拉开节点和连线，线长挑战中的一键求解演示达标布局。首次移动自动开始计时，也可以手动开始、暂停或继续。任何时候都可以单独清零计时。解开后停表，仍可继续拖动或撤销。

拖动空白处移动视图，用双指捏合、滚轮或棋盘上的按钮缩放，按 1 回正。手机全屏时，竖屏棋盘会纵向展开，出题、计时和编辑功能可从「操作」打开。求解动画可暂停、继续，动画期间也可移动和缩放视图。用键盘时，先聚焦棋盘，用 Q / E 选点，按方向键移动，按住 Shift 可以增大步幅。

解题和编辑都支持撤销与前进。用 Ctrl / ⌘ + Z 撤销，用 Ctrl + Y 或 Ctrl / ⌘ + Shift + Z 恢复撤销的操作。

## 本地运行

直接用现代浏览器打开 `index.html` 可试玩和使用快速求解。要使用全局判定或最短总线长搜索，可在项目目录运行 `python -m http.server 8000`，然后访问 [本地棋盘](http://localhost:8000/)。GitHub Pages 等静态托管可以直接运行全局判定，无需安装前端依赖。当前随机题和自定义题草稿保存在当前浏览器。

## 求解器

普通求解结合局部修补、平面重排与活动范围分析。多条边同时触碰禁行圆时，优先联动调整端点。几何搜索仍未判定时，由后台 Worker 调用 Z3。最短总线长从已通过校验的布局出发，迭代缩短并报告当前上界与可证明的全局下界。约束推导、完备性条件和基准命令见[自定义题的全局求解](./SOLVER.md)。

## 代码导航

| 想查看的功能 | 入口 |
| --- | --- |
| 界面、编辑器与存档 | [game.js](./game.js)、[editor-mechanisms.js](./editor-mechanisms.js) |
| 出题、平面嵌入与回放 | [puzzles.js](./puzzles.js)、[planarity.js](./planarity.js)、[engine.js](./engine.js) |
| 搜索顺序、通道重排与几何修补 | [solver-search.js](./solver-search.js)、[solver-relaxation.js](./solver-relaxation.js) |
| 后台求解、全局判定与线长优化 | [solver-worker.js](./solver-worker.js)、[exact-solver.js](./exact-solver.js)、[solver-length.js](./solver-length.js) |
| 回归用例与基准棋盘 | [测试入口](./tests/solver.test.js)、[棋盘样例](./tests/fixtures/) |

## 测试与基准

使用 Node.js 24 在项目根目录运行，无需安装 npm 依赖。推送到 `main` 或提交拉取请求时，GitHub Actions 会运行回归测试，并对扩展用例各预热一次、再测一次，检查结果是否稳定。

| 命令 | 检查内容 |
| --- | --- |
| `node --test tests/solver.test.js` | 求解、无解判定、间距、线长上下界与逐步回放 |
| `node tests/benchmark-layouts.cjs` | 局部修补、通道重排和线长优化的五个固定棋盘 |
| `node tests/benchmark-layouts.cjs --extended` | 共 46 个固定用例，覆盖七种模式、镜像与精确判定 |
| `node tests/compare-layouts.cjs --baseline ../jiexian-e9a2738 --pairs 8` | [准备上一版工作树](./SOLVER.md#八个用例的交替复测)后交替测量两版，核对每题结果 |
| `node tests/benchmark-extreme.cjs` | 九个[极端棋盘](./SOLVER.md#极端棋盘基准)，每例独立进程，默认限时 20 秒 |
| `node tests/benchmark-solver.cjs --crossing` | 与历史提交比较单对交叉的整图重排，其他选项见[专项基准](./SOLVER.md#专项基准) |

## 发布与许可

GitHub Pages 使用 `main` 分支根目录。更新浏览器脚本时，请同步修改 `index.html` 和 `solver-worker.js` 中对应的版本号。更新 Worker 时，也要修改 `game.js` 中的 Worker 地址和页面引用的 `game.js` 版本号。

发布到 Pagelet 时，先将待发布提交推送到 GitHub，再运行 `node scripts/package-pagelet.cjs ../jiexian-pagelet`。将生成目录或其内容的 ZIP 交给 Pagelet，ZIP 根目录须包含 `index.html`。包内的 Worker 从该 GitHub 提交读取 WASM 并校验 SHA-256。

平面性检测与增广的部分实现改编自 [NetworkX 3.5](https://github.com/networkx/networkx/tree/networkx-3.5)，许可见 [NETWORKX-LICENSE.txt](./NETWORKX-LICENSE.txt)。Z3 的版本、来源与许可见 [vendor 说明](./vendor/README.md)。
