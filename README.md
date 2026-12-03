# 录像水印工作台

React、TypeScript 和 Vite 浏览器演示版。接口以同一工作区下 `video-watermark-trace-backend/docs/openapi.json` 为准。

## 本地运行

需要 Node.js 20.19+ 或 22.12+。在前端目录运行以下命令，打开终端打印的本地地址。

```powershell
npm ci
npm run dev
```

`npm run build` 执行 TypeScript 检查并生成 `dist/`。

## 一键启动 Windows 本地演示

将两个仓库放在同一目录，先安装前后端依赖，准备好 FFmpeg、FFprobe 和 VideoSeal 模型。在前端仓库执行：

```powershell
node scripts/start-local-demo.mjs
```

脚本启动本机 API、Worker 和 Vite。等终端显示「本地演示已就绪」，打开 `http://127.0.0.1:5173`，切到「真实模式」。按 `Ctrl+C` 或输入 `q` 并回车停止这次演示。

- 终端显示「认证模式 dev」时，输入 `1` 或 `2` 并回车，分别复制导出和调查测试凭证。凭证每次启动重新生成。
- 终端显示「认证模式 local」时，向管理员获取个人凭证。管理员可在后端目录运行 `python -m vwt_api.account_cli issue-token <账号编号>`，并使用与启动脚本一致的配置和数据目录。创建账号和分配角色见后端 README 的「本机账号管理命令」。

默认使用当前终端的 `python`。如果 API 和 Worker 使用不同的 Python，或需要指定模型路径，可以在前端仓库创建不入 Git 的 `.env.demo.local`。以下是配置示例，路径按本机实际安装修改：

```dotenv
VWT_DEMO_PYTHON=C:/tools/conda/envs/vwt/python.exe
VWT_DEMO_WORKER_PYTHON=C:/tools/conda/python.exe
VWT_DEMO_WORKER_PYTHONPATH=C:/tools/conda/envs/vwt/Lib/site-packages
VWT_FFMPEG=C:/tools/conda/envs/vwt/Library/bin/ffmpeg.exe
VWT_FFPROBE=C:/tools/conda/envs/vwt/Library/bin/ffprobe.exe
VWT_VIDEOSEAL_MODEL=C:/models/y_256b_img.jit
```

API 和 Worker 使用同一个后端配置和数据目录。已有服务占用本机 8000 或 5173 端口时，脚本会报出对应端口。

换机器或启动出错时，可先运行 `node scripts/start-local-demo.mjs --check`。它会检查端口、前端依赖、API 和 Worker 的 Python 环境、配置、FFmpeg、FFprobe 及模型文件是否可读。它不会启动服务，也不会加载模型权重或执行视频处理。

## 真实模式演示

以下步骤以 `dev` 模式为例。使用 `local` 模式时，在同一个「Bearer 凭证」输入框中分别验证个人导出和调查凭证。查档时核对导出账号编号。准备一段几秒钟、可用于演示的 H.264 MP4，按上节启动服务，等终端提示就绪。

1. **连接后端。** 在网页右上角选择「真实模式」，点击「检查后端连接」，确认显示「后端服务可达」。
2. **导出录像。** 在启动终端输入 `1` 并回车，把复制的凭证粘贴到网页，点击「验证账号」。页面显示 `dev-exporter` 并进入「录像导出」。选原始录像，点「开始导出」。成品就绪后记下溯源编号，点击「下载成品 MP4」。
3. **提取成品。** 在网页侧栏打开「连接设置」，回到启动终端输入 `2` 并回车。粘贴并验证调查凭证，确认页面显示 `dev-investigator`。在「样本提取」里选刚下载的 MP4，点击「开始提取」。核对页面的候选编号是否和第 2 步一致。
4. **查询登记。** 点击候选旁的「查档」，确认编号已带入，再点击「查询」。核对登记中的申请账号 `dev-exporter`、编号签发时间和成品就绪时间。实际写盘或外发时间需结合终端审计核对。

如果导出任务持续排队，查看同一终端里的 Worker 日志，并确认 API 和 Worker 使用相同的数据目录。结束演示时回到启动终端按 `Ctrl+C`。

## 配置自己的演示视频

把测试 MP4 放在 `public/videos/`，然后编辑 `public/config.yml`。路径相对于 `public/`，用正斜杠分隔。

```yaml
demo_video: "videos/测试录像.mp4"
```

开发时保存文件即可，下次点击「使用演示录像」或「下载演示 MP4」会读取配置。如果在使用已构建的站点，把同样的配置和视频放在 `dist/` 的对应位置。仓库中的默认值为 `null`，此时仍可手动选择文件、提交模拟任务和查档。

`public/videos/` 及 `public/` 下的 MP4 已加入 Git 忽略规则。`public/` 内容会被站点直接提供，也会被 Vite 复制到构建目录，放进去的素材应当可以公开给当前站点的访问者。 [Vite 静态目录文档](https://vite.dev/guide/assets.html#the-public-directory)

## 模拟模式演示

右上角默认使用「全部权限」。切换到「导出账号」可以测试录像导出，切换到「调查账号」可以测试样本提取和溯源查档。切换会重置当前表单和任务列表，模拟登记记录保留到刷新页面。

1. 在「录像导出」选择文件或使用演示录像。显性水印开关默认关闭。提交后查看模拟任务进度与编号。下载会返回配置中的演示 MP4。
2. 在「样本提取」选择文件或使用演示录像，切换模拟结果。可演示有登记记录、有候选但查无记录、未检出、无法确认及任务失败。
3. 在「溯源查档」输入导出结果中的编号，或填入演示编号。查档页显示申请账号、签发时间和成品就绪时间。任务及查档只在当前浏览器页面会话内有效，刷新页面恢复初始演示数据。

模拟器在浏览器内处理请求，手动选取的文件仅留在本机。显性水印开关只影响模拟请求参数。

要演示两种身份协作，先用导出账号生成成品并复制溯源编号，再切换调查账号，在「溯源查档」粘贴该编号。样本提取的模拟结果由页面上的「模拟提取结果」选项决定。

## 后端契约交接

`src/api.ts` 定义请求类型和 HTTP 客户端。`src/mock.ts` 按 OpenAPI 模拟账号权限、任务状态和常见错误。上传支持 MP4、MOV、MKV，单文件最多 512 MiB。真实媒体编码由后端探测。

本地联调时，Vite 把同源路径 `/api/v1` 原样转发到 `http://127.0.0.1:8000`。真实模式的 Bearer 凭证仅在当前页面内存中保留。

工作台当前使用页面内任务列表。跨会话历史有明确需求后，再与后端确认列表接口和分页。
