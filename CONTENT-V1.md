# Studio 内容接口 v1

适用于 `remotion-studio-agent` v0.1.14 起的可编辑工程。按对象选择开放文案、颜色和素材，可以与位置、缩放及时间接口一起使用。

在 `remotion-agent-project.json` 顶层声明 `contentVersion: 1`，并在已有的 `objects[]` 条目上增加 `content`。以下为两个对象的 `content` 示例。

```json
{"text":"设计展厅","color":"#f5f2ea"}
```

```json
{"asset":{"kind":"image","default":"artwork/sunrise.svg","options":[
  {"name":"晨光","path":"artwork/sunrise.svg"},
  {"name":"夜色","path":"artwork/night.svg"}
]}}
```

- `text` 为纯文本，支持空字符串和换行，最多 4000 字符。`color` 使用 `#RRGGBB`。工程决定颜色用于文字、填充或其他属性。
- `asset.kind` 可以是 `image`、`video` 或 `audio`。工程预先登记可替换素材，路径相对于 Remotion 的公开素材目录，随工程交付。默认目录为 `public/`。使用其他目录时在工程清单中声明 `publicDir`，并在 Studio 与导出配置中使用同一目录。`check` 校验每个素材存在。
- Studio 命中代理继续使用对象的 `positionTarget` 或 `transformTarget` 和 `data-studio-agent-target`。可用 `contentValue(values, object, 'text' | 'color' | 'asset')` 读取草稿或默认值。实际渲染必须读取相同的有效值，例如 `<Img src={staticFile(contentValue(values, object, 'asset'))} />`。在 CLI 渲染中使用保存值。
- 精修文件的可选 `content` 保存按对象 ID 索引的覆盖值，例如 `{"scene:title":{"text":"今日开幕"}}`。恢复默认会删除对应覆盖值。移动、内容和时间共用保存、放弃和撤销历史。

## AI 精修提议

在「精修」中使用「生成精修提议」。助手读取当前合成的清单、选中对象及现有草稿，提出可验证的文案、颜色、素材、位置、缩放和帧数操作。素材提议仅可选择已登记的素材。预览可以来回切换，接受到草稿后整批计为一步。使用「保存精修」写入项目。跨合成或草稿已经改变时需重新生成提议。

工程使用动态事件范围时，清单应提供保守的有效范围，让 AI 的静态校验与运行时一致。结构化提议按合成作用域编辑清单里的对象。跨合成、修改组件源码或增加新字段可走 Studio「对话」里的源码任务。

随包起步样板提供标题和两张预登记图片，可验证两类操作保存后在 Remotion 导出中生效。
