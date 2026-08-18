# 映造 · 图视频工作室

本地网页工具：调用 Agnes 生成图片、视频，并支持文本聊天。图片和视频保存在 `output/`，对话保存在 `chats/`。

- 图片：[Agnes Image 2.1 Flash](https://www.agnes-ai.com/zh-Hans/docs/agnes-image-21-flash)
- 视频：[Agnes Video V2.0](https://www.agnes-ai.com/zh-Hans/docs/agnes-video-v20)
- 聊天：[Agnes 2.0 Flash](https://www.agnes-ai.com/zh-Hans/docs/agnes-20-flash) / [2.5 Flash](https://www.agnes-ai.com/zh-Hans/docs/agnes-25-flash) / [2.5 Pro Alpha](https://www.agnes-ai.com/zh-Hans/docs/agnes-25-pro-alpha) / [2.5 Pro](https://www.agnes-ai.com/zh-Hans/docs/agnes-25-pro)

## 准备

1. 在 [Agnes 控制台](https://platform.agnes-ai.com/) 创建 API Key
2. 复制环境变量模板并填入密钥：

```powershell
copy .env.example .env
```

编辑 `.env`，填入：

```
AGNES_API_KEY=你的密钥
```

## 启动

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app:app --reload --port 7860
```

浏览器打开 <http://127.0.0.1:7860>。

## 用法

顶栏切换 IMAGE / VIDEO / CHAT。

### 图片

左侧写镜头说明，右侧片门出结果。清晰度 `1K`–`4K`（默认 `1K`），画幅默认 `16:9`。

- 不传参考图：文生图
- 1 张参考图（拖入、本地选择或公网 URL）：图生图
- 2 张及以上：多图合成

### 视频

异步任务：先创建，再轮询进度。时长 3 / 5 / 10 / 18 秒；画幅 16:9、4:3、1:1、3:4、9:16。

- 不传参考图：文生视频
- 1 张参考图：图生视频
- 2 张及以上：关键帧过渡

图生视频和关键帧更稳妥的方式是填公网可访问的图片 URL。底部作品条可回看本机 `output/` 中的最近结果。

### 聊天

左栏是本机会话，中间空态显示当前模型（点标题切换），下方输入。Enter 发送，Shift+Enter 换行。

- 模型：`agnes-2.0-flash`、`agnes-2.5-flash`（默认）、`agnes-2.5-pro-alpha`、`agnes-2.5-pro`
- 流式输出：回答逐字出现
- 思考：输入框旁打开「思考」，会显示模型的思考过程
- 图像理解：点「附图」或拖入图片；也可在对话里理解已附图的内容
- 会话保存在本机 `chats/`，刷新后可从历史记录继续
