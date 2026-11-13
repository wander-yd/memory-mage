# 法师对决工作台

纯静态网站，没有构建步骤，没有服务器。

- `index.html`：场景预览（伪 3D 视差、灯光、角色动画、可改文字的界面）
- `convert.html`：转换与检查（还原像素格、去背景、调色板、sprite sheet 导出、逐帧检查）

## 改内容不用改代码

- `data/scene.json`：图层、深度、灯光位置、火球飞行、火盆位置
- `data/actors.json`：角色的每个动作用哪张 sheet、几帧、帧率、节拍、在场景里的位置

## 代码结构

```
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
