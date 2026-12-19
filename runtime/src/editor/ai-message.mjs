import {ui} from '../../../src/language.mjs';

// Translate known failures at display time. Preserve model answers and project
// data in storage so switching languages and reopening a chat remain possible.
export function aiMessage(error){
  const text=String(error?.message??error??'').trim();
  if(!text)return '';
  // Frame numbers in a conflict message are not HTTP status codes.
  const status=text.match(/(?:^|HTTP(?: error)?[ :]+|["']?status(?:Code)?["']?[:= ]+)([45]\d\d)\b/i)?.[1];
  if(/not supported by any configured account|model[_ -]not[_ -]found|unknown model|model.*(?:unavailable|not supported|does not exist)/i.test(text))
    return ui('当前账号无法使用这个模型。请换一个可用模型，或请服务商确认账号权限。','This account cannot use that model. Choose another model or check access with your provider.');
  if(/insufficient.quota|insufficient.balance|额度不足|余额不足/i.test(text))
    return ui('AI 服务额度不足。请检查账号余额或换一个可用模型。','Your AI quota is exhausted. Check your balance or choose another model.');
  if(status==='401'||status==='403'||/unauthori[sz]ed|invalid.api.key|not logged in|登录失败/i.test(text))
    return ui('AI 服务未能验证账号。请重新登录或检查服务商的访问权限。','Sign in again or check your AI provider permissions.');
  if(status==='429'||/rate.limit|too many requests/i.test(text))
    return ui('请求太频繁，请稍等片刻再试。','Too many requests. Wait a moment and try again.');
  if(status?.startsWith('5')||/fetch failed|failed to fetch|ECONN|ENOTFOUND|network error|timed? ?out|超时/i.test(text))
    return ui('暂时无法连接 AI 服务。请检查网络，稍后再试。','Cannot reach the AI service. Check your connection and try again.');
  if(/同一帧只能.{0,18}一个(?=.*关键帧)|同一帧.{0,24}两个.{0,12}关键帧|同帧.{0,50}生效|keys.{0,24}递增|关键帧.{0,15}(重复|严格递增)/i.test(text))
    return ui('同一图层在同一帧只能有一个关键帧。请把两个动作放在不同帧，或只保留一个。','A layer can have only one keyframe per frame. Move one action to another frame or keep just one.');
  if(/当前合成未声明对象|未知实例|找不到检查图层/.test(text))
    return ui('找不到要修改的图层。请重新选中图层后再试。','The target layer was not found. Select it again and retry.');
  if(/图层不可编辑|含锁定实例/.test(text))return ui('请先解锁图层或它所在的组，再试一次。','Unlock the layer or its group first.');
  const offset=text.match(/素材剩余时长不足，请将起播位置设为 0 到 (\d+) 帧/);
  if(offset)return ui(offset[0]+'。',`Not enough footage remains. Set the start between frames 0 and ${offset[1]}.`);
  if(/trimBefore|媒体时间越界/.test(text))return ui('起播位置超出了素材时长。请将起播位置调早，或缩短片段。','Move the starting point earlier or shorten the clip.');
  if(/属性超出范围|缩放范围|透明度越界/.test(text))return ui('数值超出了允许范围。请查看属性面板中的可用范围，再调整要求。','Check the allowed range in the properties panel and adjust your request.');
  if(text.includes('模型返回的 JSON 不完整'))
    return ui('模型返回的内容不完整。请减少镜头数或切换模型。','The model response was incomplete. Try fewer shots or another model.');
  if(/已自动重试一次|unexpected token|invalid json|JSON.parse|操作格式|无效操作/i.test(text))
    return ui('AI 返回的修改方案无法使用。请把要求拆成几步，再逐项尝试。','The proposed edits could not be used. Try one change at a time.');
  if(/Bearer\s|sk-[\w-]+|https?:\/\/|\/Users\/|[A-Z]:\\|^\s*[\[{]|^(?:Type|Range)?Error:/.test(text))
    return ui('AI 请求未完成。请检查模型设置，稍后再试。','The AI request failed. Check the model settings and try again.');
  return text;
}

export function scopeMessage(id,rows){
  const name=rows?.find(row=>row.id===id)?.name;
  const layer=name?ui('“'+name+'”','“'+name+'”'):ui('其他图层','another layer');
  return ui(`方案还会修改未选中的${layer}。未应用修改。请调整选区或要求 AI 只改选中的图层。`,
    `The proposal would also change ${layer} outside your selection. Nothing was applied. Adjust your selection or ask AI to edit selected layers only.`);
}
