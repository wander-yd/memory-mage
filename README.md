# 法师对决工作台

纯静态网站，没有构建步骤，没有服务器。

- `game.html`：对战（双人同屏轮流，8 回合）
- `index.html`：场景预览（伪 3D 视差、灯光、角色动画、可改文字的界面）
- `convert.html`：转换与检查（还原像素格、去背景、调色板、sprite sheet 导出、逐帧检查）

## 改内容不用改代码

- `data/scene.json`：图层、深度、灯光位置、火球飞行、火盆位置
- `data/actors.json`：角色的每个动作用哪张 sheet、几帧、帧率、节拍、在场景里的位置

## 代码结构

```
js/game/rules.js       游戏规则：出题、评分、结算（纯函数，有测试）
js/game/stage.js       对战场景：按结算事件播放火球、冰盾、闪电、受击
js/game/main.js        对战页的回合流程
js/scene/renderer.js   WebGL 绘制，不知道任何角色
js/scene/main.js       读数据、每帧生成绘制列表、控件
js/scene/hud.js        界面文字和技能卡
js/convert/pixelate.js 检测像素格、每格取主色
js/convert/background.js 去背景
js/convert/palette.js  整套帧共用的调色板
js/convert/pipeline.js 唯一的转换流程，预览和导出都走它
js/convert/main.js     转换页的界面
js/shared/store.js     转换页把 sheet 交给场景页（只存在本机浏览器）
```

## 本地运行

```
python3 -m http.server 8000
```

## 测试

```
node --test tests/rules.test.mjs
```

## 规则改动（相对 v0.3）

- 冰盾：每复原 2 个符号 +1 防御，最多 4 点（原来对 1 个就有固定 3 点）
- 反伤：挡下伤害的 25%，向上取整（原来向下取整，实际永远是 0）

## 场景分层（v2）

`assets/layers/v2/` 里是按远近切的 7 层：天空、远景、后墙、地面、左侧建筑、右柱、前景石头。
- 天空层是完整不透明的，柱子和墙后面画的是延续的夜空，不会露出"残影"。
- 天空和石头的分界用场景层自带的透明度；右柱用自动分割切出柱身，在柱脚截断。
- 每层被前景挡住的边缘往里多延伸约 40 像素，视角移动时露出来的是合理的延续。地面在石头后面用的是之前补好的版本。
- 颜色来自不带法术光的场景，火球的光仍然单独叠。
层的顺序和深度写在 `data/scene.json`；旧的单层场景（`1_far.png`、`2_stage.png`、`7_rocks.png`）还在，可以换回去。
