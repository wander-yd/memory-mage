# 法师对决工作台

纯静态网站，没有构建步骤，没有服务器。

- `game.html`：对战（双人同屏轮流，8 回合）
- `index.html`：场景预览（伪 3D 视差、灯光、角色动画、可改文字的界面）
- `workshop.html`：像素工坊（还原像素格、去背景、调色板、逐帧修改、sprite sheet 导出）。`convert.html` 只是跳转到这里的旧地址

## 改内容不用改代码

- `data/scene.json`：图层、深度、灯光位置、火球飞行、火盆位置
- `data/actors.json`：角色的每个动作用哪张 sheet、几帧、帧率、节拍、在场景里的位置

## 代码结构

```
js/game/rules.js         游戏规则：出题、评分、结算（纯函数，有测试）
js/game/stage.js         对战场景：按结算事件播放火球、冰盾、闪电、受击
js/game/main.js          对战页的回合流程
js/scene/renderer.js     WebGL 绘制，不知道任何角色
js/scene/main.js         场景预览页：施法演示和各种控件
js/scene/hud.js          界面文字和技能卡
js/shared/sceneDraw.js   两个页面共用的场景绘制：载入贴图、每种图层的绘制、鼠标视差
js/shared/scenes.js      场景列表、当前场景、载入场景数据
js/shared/fx.js          火光、雾、闪烁和动画帧率的设置（按场景记在本机浏览器）
js/shared/storage.js     不会出错的 localStorage 读写
js/shared/store.js       像素工坊把 sheet 交给场景页（只存在本机浏览器）
js/shared/fullscreen.js  全屏按钮
js/shared/util.js        小工具：$、clamp、lerp、esc 等
js/workshop/main.js      像素工坊的界面
js/workshop/convert.js   唯一的转换流程，预览和导出都走它
js/workshop/engine-worker.js  在后台线程跑两个转换引擎（Pixel Snapper、unfake）
js/workshop/background.js 去背景
js/workshop/palette.js   整套帧共用的调色板
js/workshop/image.js     图片小工具
js/workshop/persist.js   工坊的自动保存
tools/terrace/           做月下石台图层时用的一次性脚本，见里面的 README
```

图层在 JSON 里用标记说明自己是什么，代码按标记画，不认图层的 id：
`actor`（红法师）、`projectile`（火球）、`shield`（冰盾）、`anim`（火盆）、`mage: 0/1`（属于哪个法师，跟着法师移动、闪白、倒下）、`shadow`（法师的影子）。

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


## 对战界面与屏幕适配

- Duel 的交接、分配、记忆、答题和结算都在 `.stage` 内的交互层，战斗播放时收起大面板，只保留简短提示。
- 菜单位于游戏内，提供重开（仍需点两次）、动画、场景和规则。菜单不暂停学习／回忆计时；切换场景沿用现有重新载入行为。
- 普通窗口和全屏使用同一套界面，按浏览器可见宽高等比缩放；小窗口只允许内部交互区滚动。Preview 仍是独立调试页。
- 本轮边界：保留规则、回合、素材、绘制分辨率、摆动 70/38 和雾气默认 0.5；不加入新玩法。
- 验收：完整双人回合及下一回合；零秒技能、超时提交、重开、菜单关闭与键盘焦点；普通／小窗口／全屏不出现画面外游戏操作。

本轮验证：`node --test tests/*.test.mjs` 共 15 项通过；浏览器实际走通三种题型（4/4、8/8、6/6）、双人回合结算、第二回合、菜单 Escape／重开、加速计时自动提交。`tests/layout.html` 提供 1366×650、900×600、390×700、844×300 四个固定视口；分配界面都在场景内，无横向溢出或页面滚动，小尺寸仅内部滚动。当前自动化浏览器没有 WebGL，战斗美术／实际 GPU 动画及笔电手感仍需实机检查。

动画启动：Preview 与 Duel 素材加载完成后默认播放循环动画；网页内开关优先，加载期间的选择也会保留。Duel 停止指针操作 1.8 秒后自动摆动，使用已保存的自动幅度（默认 38 px）；指针操作使用手动幅度（默认 70 px），最终偏移平滑过渡。`tests/animation-startup.test.mjs` 覆盖启动、等待切换及异步加载期间的开关选择；共 19 项自动测试通过，实际 GPU 画面需实机确认。
