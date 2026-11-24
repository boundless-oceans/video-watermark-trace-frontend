# 录像水印工作台

React、TypeScript 和 Vite 浏览器演示版。使用工作区根目录的 `API与命令行契约草案.md` 作为接口依据。

## 本地运行

需要 Node.js 20.19+ 或 22.12+。在前端目录运行以下命令，打开终端打印的本地地址。

```powershell
npm ci
npm run dev
```

`npm run build` 执行 TypeScript 检查并生成 `dist/`。

## 配置自己的演示视频

把测试 MP4 放在 `public/videos/`，然后编辑 `public/config.yml`。路径相对于 `public/`，用正斜杠分隔。

```yaml
demo_video: "videos/测试录像.mp4"
```

开发时保存文件即可，下次点击「使用演示录像」或「下载演示 MP4」会读取配置。如果在使用已构建的站点，把同样的配置和视频放在 `dist/` 的对应位置。仓库中的默认值为 `null`，此时仍可手动选择文件、提交模拟任务和查档。

`public/videos/` 及 `public/` 下的 MP4 已加入 Git 忽略规则。`public/` 内容会被站点直接提供，也会被 Vite 复制到构建目录，放进去的素材应当可以公开给当前站点的访问者。 [Vite 静态目录文档](https://vite.dev/guide/assets.html#the-public-directory)

## 演示流程

1. 在「录像导出」选择文件或使用演示录像。显性水印开关默认关闭。提交后查看模拟任务进度与编号。下载会返回配置中的演示 MP4。
2. 在「样本提取」选择文件或使用演示录像，切换模拟结果。可演示有登记记录、有候选但查无记录、未检出、无法确认及任务失败。
3. 在「溯源查档」输入导出结果中的编号，或填入演示编号。查档页显示申请账号、签发时间和成品就绪时间。任务及查档只在当前浏览器页面会话内有效，刷新页面恢复初始演示数据。

模拟器在浏览器内处理请求，手动选取的文件仅留在本机。显性水印开关只影响模拟请求参数。桌面打包和真实视频处理由之后的联调覆盖。

## 后端契约交接

`src/api.ts` 保存按草案建立的临时类型和 HTTP 客户端。`src/mock.ts` 模拟 `/api/v1` 的请求响应，逐任务编号查询。取得后端 `openapi.json` 后，用实际契约校准类型、鉴权和错误处理，再接入真实 HTTP 请求。

| 优先级 | 涉及接口 | 待后端确认 |
| --- | --- | --- |
| 联调前 | `GET /api/v1/me`、全部受保护接口 | 明确测试 Bearer 凭证的发放方式，以及 `401`、`403`、`404` 和媒体探测失败的稳定 `error.code`。同源代理或跨域直连择一。跨域直连时允许 `Authorization`、`Idempotency-Key`，并向浏览器暴露响应头 `Location` 和 `Content-Disposition`。 |
| 联调前 | `POST /api/v1/assets` | 明确允许的输入格式、单文件大小上限，以及文件不可识别时的 HTTP 状态与错误码。若限制会因部署改变，再评估用接口提供 `max_upload_bytes` 和 `supported_media_types` 等信息。 |
| 有跨会话历史需求时 | 建议新增 `GET /api/v1/jobs` | 工作台当前只显示本次会话。服务端历史至少需要返回 `job_id`、`type`、`status`、`original_filename` 和 `submitted_at`，以便按权限列出历史任务。 |
