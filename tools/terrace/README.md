# 月下石台 素材脚本

这些是做「月下石台」图层时一次性用的 Python 脚本，留作记录。网站运行不需要它们。

大多数脚本读的是没有放进仓库的原始图（`src/`、`keyed/`、`layers/`，以及当时对话里上传的参考图路径），所以在仓库里直接运行会找不到文件。要重做图层，需要先把原始图放回这些目录，并改掉脚本里写死的路径。

| 脚本 | 作用 | 输入 | 输出 |
| --- | --- | --- | --- |
| `key.py` | 给原始图去背景 | `src/*.png` | `keyed/*.png` |
| `fit.py` | 把新图层对齐到旧的 v2 图层 | `keyed/`、`assets/layers/v2/`（写死的绝对路径） | 打印位置和缩放 |
| `build2.py` | 早期版本的图层合成（已被 `build3.py` 取代） | `keyed/` | 输出目录 + `v3_layer_map.png` |
| `build3.py` | 当前图层：对齐、调色、生成亮/暗两套和火光图 | `keyed/`、参考图 | `v5/*.png`、`v5/*_light.jpg` |
| `fixlight.py` | 按整张场景图统一每层的明暗 | `src/`、`layers/` | `layers_cc/` |
| `measure.py` | 比较我们的图和参考图的明暗对比 | 参考图 | 打印数字 |
| `red_shadow.py` | 红法师的地面影子 | `assets/sprites/terrace/red_back.png` | `assets/layers/terrace/red_shadow.png` |
| `mages.py` | 所有法师的像素图：每个字母是一个像素，改造型就改这里 | 无 | 由 `mage_moves.py` 读取 |
| `mage_moves.py` | 红、蓝法师和六个对手（Boss 有两个型态）的动作图、站立图、菜单头像 | `mages.py` | `assets/sprites/terrace/moves_*.png`、`still_*.png`、`red_back.png`、`blue_front.png`、`assets/ui/book/mage-*.png` |

`red_shadow.py` 和 `mage_moves.py` 可以在仓库根目录直接运行：

```
python3 tools/terrace/mage_moves.py
python3 tools/terrace/red_shadow.py
```

需要的库：numpy、Pillow、scipy、scikit-image。
