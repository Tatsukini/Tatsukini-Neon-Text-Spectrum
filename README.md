# Tatsukini-Neon-Text-Spectrum

用文字与数字构成频谱形状的 **NEON//SCOPE** 插件模块。每个字符就是一根频谱柱，能量越高字形越靠后，可竖排或环形排列。

参考的是 Phonk 类可视化里那种白粗数字环 / 数字柱的做法。

## 安装

在 NEON//SCOPE 的 **设置 → 插件 → 从 GitHub 安装** 里填：

```
Tatsukini/Tatsukini-Neon-Text-Spectrum
```

装好后在「模块库 → 文字频谱」添加即可。

- 需要 **NEON//SCOPE apiVersion 2 及以上**（`V0.1.4_Alpha_Canary_1202_4` 起）。
- 权限只声明了 `modules`，不联网、不读本机文件。

## 可调参数

| 参数 | 说明 |
| --- | --- |
| 字符集 | 频谱用到的字符，默认 `0123456789#@%&$*+=/\|<>`，最多 64 个字符 |
| 排列方式 | 竖排柱状 / 环形 |
| 频谱柱数量 | 8–160，环形模式下就是环上的柱数 |
| 字号 | 6–72 px，柱高由字号堆叠决定 |
| 字重 | 300 / 400 / 600 / 700 / 900 |
| 柱间距 | 0–12 px |
| 平滑 | 0–95%，越高越绵、越低越跳 |
| 字符颜色 | 含透明度的十六进制颜色 |
| 描边 | 只描边不填充，做镂空数字效果 |
| 反相字符 | 能量越高用越靠前的字符（字符集顺序反过来） |
| 乱序字符 | 每帧随机取字符，做躁动感 |

## 工作方式

- 频谱数据取自音频分析帧的 `freqL` / `freqR`（dB），按对数分布的频段映射到每根柱子，再把 dB 归一化成 0–1。
- 每根柱子的高度按「平滑」参数做一阶低通，状态保存在模块自己的 `state` 里，切模块不会串。
- 字符按能量从下往上（环形是从内往外）堆叠，越靠外透明度越低。

## 开发

```
plugin.json   插件清单（name 必须匹配 Tatsukini-Neon-*）
index.js      入口，导出 activate(context) / deactivate()
```

模块通过 `context.registerModule(spec)` 注册，`draw(ctx, mod, body, frame, state, env)` 里画。完整的 ModuleSpec 与绘制上下文说明见 NEON//SCOPE 仓库的 `PLUGIN_SPEC.md`。

## 许可

AGPL-3.0-or-later，与 NEON//SCOPE Canary 频道一致。
