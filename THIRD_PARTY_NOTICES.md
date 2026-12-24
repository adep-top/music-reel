# 第三方组件声明

本项目以 MIT 协议发布；运行时会加载/打包以下第三方开源组件，各自保留原许可：

| 组件 | 版本 | 许可 | 用途 | 备注 |
| --- | --- | --- | --- | --- |
| [marble-drop-mv](https://github.com/GordenSun/marble-drop-mv) | 见 `public/marble-drop/LICENSE-marble-drop-mv.txt` | MIT | 「3D 纸墙」渲染内核（`public/marble-drop/js/{level,scene,props,director_fx}.js`），以及内置的 20 组 320 张贴纸、4 组 64 张图片立牌素材 | 引擎文件与上游仓库逐字节一致，未修改；关卡数据由本项目 `web/src/render/mdPlan.js` 生成 |
| [three](https://threejs.org/)（`public/marble-drop/vendor/three.module.min.js`） | 见 `public/marble-drop/vendor/THREE-LICENSE` | MIT | 3D 纸墙场景渲染（独立副本，供 iframe 宿主页 importmap 使用，不进主包） | |
| [站酷快乐体 ZCOOL KuaiLe](https://github.com/googlefonts/zcool-kuaile) | 见 `public/marble-drop/fonts/OFL.txt` | SIL Open Font License 1.1 | 墙上手写体标题与歌词 | 未修改字体文件 |
| [mediabunny](https://mediabunny.dev/) | 1.66.8 | MPL-2.0 | 浏览器内 WebCodecs 逐帧编码 + MP4/WebM 封装（精确帧导出通道） | 以未修改的 npm 依赖形式使用，仅动态 `import()`，不进入首屏包 |
| [butterchurn](https://github.com/jberg/butterchurn) | 2.6.7 | MIT | 3D 纸墙工作台页面级「氛围底」（WebGL 音乐可视化背景，22s 换预设） | 以未修改的 npm 依赖形式使用，仅在工作台开启氛围底时动态 `import()`，不进入首屏包，不进成片 |
| [butterchurn-presets](https://github.com/jberg/butterchurn-presets) | 2.4.7 | MIT | 氛围底预设集（仅用 `butterchurnPresetsMinimal`） | 同上，动态加载 |
| [three](https://threejs.org/) | 见 `package.json` | MIT | 玻璃折射层渲染 | |
| [planck](https://piqnt.com/planck.js/) | 见 `package.json` | MIT | 刚体物理（240Hz 子步） | |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | 见 `web/src/lib/qr.js` 头部署名 | MIT | 作品分享链接二维码本地生成（`web/src/lib/qr.js`，仅 8-bit byte 模式 + canvas 自绘裁剪版，无运行时网络请求） | 裁剪自上游，MIT 署名保留在源文件头注释 |
| [vue](https://vuejs.org/) | 见 `package.json` | MIT | 前端框架 | |

MPL-2.0 说明：MPL 是文件级弱著佐权，允许在采用其他许可证的项目中作为依赖使用；本项目未修改 mediabunny 源码，其许可声明随 `node_modules/mediabunny/LICENSE` 一同分发。如需修改其源码，修改后的文件须以 MPL-2.0 公开。
