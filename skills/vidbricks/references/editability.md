# 将可编辑要求转成验收动作

先把每条明确需求对应到具体合成、稳定图层 ID、测试值、预期联动对象和不应受影响的对象。以用户指定的测试值优先。对照实际图层和已保存的精修数据，不能仅根据图层名字判定通过。

有独立编辑或分组要求且可写工程时，在工程根目录维护 `vidbricks-checks.json`。保留仍适用的已有用例，使用真实 ID 和不同于当前值的合法测试值。每条从同一份已保存数据独立模拟，检查不会保存模拟修改。无需为无关能力添加用例。

```json
[
  {"composition":"Ad","id":"cup","op":"group","value":["photo","steam","cup-bgm"]},
  {"composition":"Ad","id":"cup","op":"move","value":[24,0],"frame":48,"follows":["photo","steam"],"unchanged":["logo"]},
  {"composition":"Ad","id":"steam","op":"props","value":{"speed":2},"unchanged":["photo","logo"]},
  {"composition":"Ad","id":"price","op":"text","value":"¥29.90","unchanged":["logo"]},
  {"composition":"Ad","id":"photo","op":"asset","value":"Media/other.png"},
  {"composition":"Ad","id":"cup-bgm","op":"anchor","value":"photo"},
  {"composition":"Ad","id":"click","op":"anchor","value":"button"}
]
```

- `group` 校验列出的直接子层，`anchor` 分别校验动作音效、BGM、旁白的所属对象。`follows` 用于画面位移，音轨另查时间联动和实际混音。`move` 为画幅像素相对位移，`follows` 要求同帧可见且位移一致。`text`、`color`、`asset` 修改已开放的内容。`props` 只能改当前实例已开放的参数，例如蒸汽的速度。`unchanged` 对比指定层在验收帧的变换、可见性、时间、参数和内容。frame 省略时取有效区间中点。
- 换图测试使用已声明且存在的另一个选项。只有一个素材且没有可用替换件时，如实记录“未实测替换”，不要虚构文件或用原值冒充测试。已有工程改稿后检查测试值是否仍能产生实际变化。
- 执行 `npm run check -- --edits` 或 `video_check`，查看逐项结果。报错先修复对应图层或明显错误的测试数据，再复测。不可删掉失败要求来通过检查。外部 MCP 的 video_check 不执行绘制，pending 表示尚待渲染。CLI 的 check --edits 和 App 生成验收会逐项比较自绘参数，显式 move、text、color、props、asset 测试分别核对独显、合成预览和导出，音轨比较独显与完整混音的实际采样。只在检查模式或 Canvas 独显时生效的参数不能算通过。条件参数用 frame 和 value 指定生效状态。只有一个源文件时另查替换，不得把未验证项写成通过。同步检查合成画面和最终混音，防止遮挡、相位或静音影响结果。
- 改已有关键帧时，layer 操作可用 `value.keyEdits` 只传源帧 f 和变化字段。新增、删除或重新定时才需要完整 keys。图层有关键帧时，opacity 在当前源帧生效，音轨对应音量。
- 画面验收需另外抽帧或预览。在副本或可撤销草稿中改参数并检查前后两个以上时间点，确认绘制函数实际使用该值。检查长文案、换图比例、组内遮挡、出入场与声音，必要时验证保存重开。不得把模拟通过写成画面或声音已验证。
- 只有在线编辑工具时，基于最新 revision 用 studio_preview 检验变更和波及范围，勿应用测试值。交付时合并说明已验证、未验证和受限项。
