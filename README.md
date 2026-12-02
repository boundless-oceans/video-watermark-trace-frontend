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

脚本启动本机 API、Worker 和 Vite。等终端显示「本地演示已就绪」，打开 `http://127.0.0.1:5173`，切到「真实模式」。在脚本终端输入 `1` 或 `2` 并回车，分别复制导出和调查测试凭证。凭证每次启动重新生成。按 `Ctrl+C` 或输入 `q` 并回车停止这次演示。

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

## 配置自己的演示视频

把测试 MP4 放在 `public/videos/`，然后编辑 `public/config.yml`。路径相对于 `public/`，用正斜杠分隔。

```yaml
demo_video: "videos/测试录像.mp4"
```

开发时保存文件即可，下次点击「使用演示录像」或「下载演示 MP4」会读取配置。如果在使用已构建的站点，把同样的配置和视频放在 `dist/` 的对应位置。仓库中的默认值为 `null`，此时仍可手动选择文件、提交模拟任务和查档。

`public/videos/` 及 `public/` 下的 MP4 已加入 Git 忽略规则。`public/` 内容会被站点直接提供，也会被 Vite 复制到构建目录，放进去的素材应当可以公开给当前站点的访问者。 [Vite 静态目录文档](https://vite.dev/guide/assets.html#the-public-directory)

## 演示流程

右上角默认使用「全部权限」。切换到「导出账号」可以测试录像导出，切换到「调查账号」可以测试样本提取和溯源查档。切换会重置当前表单和任务列表，模拟登记记录保留到刷新页面。

1. 在「录像导出」选择文件或使用演示录像。显性水印开关默认关闭。提交后查看模拟任务进度与编号。下载会返回配置中的演示 MP4。
2. 在「样本提取」选择文件或使用演示录像，切换模拟结果。可演示有登记记录、有候选但查无记录、未检出、无法确认及任务失败。
3. 在「溯源查档」输入导出结果中的编号，或填入演示编号。查档页显示申请账号、签发时间和成品就绪时间。任务及查档只在当前浏览器页面会话内有效，刷新页面恢复初始演示数据。

模拟器在浏览器内处理请求，手动选取的文件仅留在本机。显性水印开关只影响模拟请求参数。桌面打包和真实视频处理由之后的联调覆盖。

要演示两种身份协作，先用导出账号生成成品并复制溯源编号，再切换调查账号，在「溯源查档」粘贴该编号。样本提取的模拟结果由页面上的「模拟提取结果」选项决定。

## 后端契约交接

`src/api.ts` 定义请求类型和 HTTP 客户端。`src/mock.ts` 按 OpenAPI 模拟账号权限、任务状态和常见错误。上传支持 MP4、MOV、MKV，单文件最多 512 MiB。真实媒体编码由后端探测。

本地联调时，Vite 把同源路径 `/api/v1` 原样转发到 `http://127.0.0.1:8000`。后端启动后，在页面右上角选择「真实模式」，先检查后端连接，再粘贴后端生成的测试 Bearer 凭证验证账号。凭证仅在当前页面内存中保留。

使用导出凭证验证后，真实模式显示「录像导出」。选一段短 MP4，点击「开始导出」，等 Worker 处理完成再点「下载成品 MP4」。如任务一直排队，检查 Worker 是否启动、与 API 是否使用同一数据目录。

换用调查凭证验证，将下载的成品原样上传到「样本提取」，点击「开始提取」。候选结果上的「查档」会带入编号，点击「查询」读取登记记录。也可手动输入编号。检查候选编号和原导出编号是否一致，并核对申请账号及登记时间。

工作台当前使用页面内任务列表。跨会话历史有明确需求后，再与后端确认列表接口和分页。
