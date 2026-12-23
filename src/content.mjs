import {isPositionId} from './position.mjs';

export const contentVersion = 1;
export const maxTextLength = 4000;
export const contentFields = ['text', 'color', 'asset'];
const assetTypes = {
  image: /\.(?:avif|gif|jpe?g|png|svg|webp)$/i,
  video: /\.(?:m4v|mov|mp4|webm)$/i,
  audio: /\.(?:aac|flac|m4a|mp3|ogg|opus|wav)$/i,
};
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.length <= maxTextLength && !value.includes('\0');
const isColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
// Paths are literal filesystem names. assetUrl encodes # and % per segment.
export function isAssetPath(value) {
  return typeof value === 'string' && value.length <= 512 && !/[\\:?\x00-\x1f\x7f]/.test(value) &&
    value.split('/').every(part => part.trim() === part && part.length && !part.startsWith('.'));
}

// A custom drawing may consume a sequence of images. Cross-kind choices
// use a native media surface, never pass an MP4 into the image painter.
export function visualSlot(layer) {
  return !!layer && !layer.audio && !layer.group &&
    ['image','video'].includes(layer.content?.asset?.kind);
}

export function validateContentDefinition(fields,allowVisualMix=false) {
  if (!record(fields) || !Object.keys(fields).length || Object.keys(fields).some(field => !contentFields.includes(field))) throw Error('内容接口字段无效');
  if (Object.hasOwn(fields, 'text') && !isText(fields.text)) throw Error('文案默认值无效');
  if (Object.hasOwn(fields, 'color') && !isColor(fields.color)) throw Error('颜色默认值需要 #RRGGBB');
  if (Object.hasOwn(fields, 'asset')) {
    const {kind, default: path, options} = fields.asset ?? {};
    if (!Object.hasOwn(assetTypes, kind) || !Array.isArray(options) || !options.length) throw Error('素材需要声明类型与工程素材选项，content.asset 需要 {kind,default,options:[{name,path}]}，或使用 kind 和 path 创建媒体层');
    const paths = new Set();
    for (const item of options) {
      const type=item?.kind??kind;
      if(item?.duration!==undefined&&(!Number.isFinite(item.duration)||item.duration<=0))throw Error('素材时长无效');
      if (type!==kind && !(allowVisualMix && kind!=='audio' && ['image','video'].includes(type) && item.path!==path))
        throw Error('素材选项类型无效');
      if (!isAssetPath(item?.path) || !assetTypes[type].test(item.path) || paths.has(item.path) ||
          typeof item.name !== 'string' || !item.name.trim() || item.name.length > 160) throw Error('素材选项无效或重复');
      paths.add(item.path);
    }
    if (!paths.has(path)) throw Error('默认素材必须在选项中');
  }
  return fields;
}

export function contentValue(values, object, field) {
  const overrides = Object.hasOwn(values?.content ?? {}, object.id) ? values.content[object.id] : undefined;
  const fallback = field === 'asset' ? object.content?.asset?.default : object.content?.[field];
  return overrides && Object.hasOwn(overrides, field) ? overrides[field] : fallback;
}

export function validateContentOverrides(content, objects) {
  if (!record(content)) throw Error('内容精修数据无效');
  for (const [id, fields] of Object.entries(content)) {
    const definition = objects?.get(id)?.content;
    if (!isPositionId(id) || !record(fields) || (objects && !definition)) throw Error(`未声明的内容对象：${id}`);
    for (const [field, value] of Object.entries(fields)) {
      const valid = {text: isText, color: isColor, asset: isAssetPath};
      if (!Object.hasOwn(valid, field) || !valid[field](value) || (definition && !Object.hasOwn(definition, field)) ||
          (definition && field === 'asset' && !definition.asset.options.some(item => item.path === value))) throw Error(`内容参数无效：${id} / ${field}`);
    }
  }
  return Object.fromEntries(Object.entries(content).filter(([, fields]) => Object.keys(fields).length));
}

export function setContentValue(values, object, field, value) {
  const {id} = object;
  const content = {...values.content};
  const fields = {...(Object.hasOwn(content, id) ? content[id] : {})};
  // Define own properties even when an object ID coincides with a JS prototype key.
  if (value === null || value === contentValue({}, object, field)) delete fields[field];
  else fields[field] = value;
  if (Object.keys(fields).length) Object.defineProperty(content, id, {value: fields, enumerable: true, configurable: true, writable: true});
  else delete content[id];
  if (!Object.keys(content).length && !Object.hasOwn(values, 'content')) return values;
  return {...values, content};
}
