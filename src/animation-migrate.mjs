import {upgradeCopy} from './migration.mjs';

export async function migrateAnimation(source,destination,{stretch=[],...options}={}) {
  const {target,checked}=await upgradeCopy(source,destination,options,spec=>{
    const ids=new Set(stretch);
    for(const scene of spec.compositions){
      if(!scene.animationVersion){
        for(const n of scene.objects)if(['animation','timeMode','sync','clock'].some(key=>Object.hasOwn(n,key)))
          throw Error(`旧图层 ${n.id} 使用了动画保留字段，请先确认其含义`);
        scene.animationVersion=1;
        scene.defaultTimeMode='source';
      }
      for(const n of scene.objects)if(!n.audio&&ids.delete(n.id))n.timeMode='stretch';
    }
    if(ids.size)throw Error('找不到画面层 '+[...ids].join(', '));
  });
  return {target,warnings:checked.warnings??[]};
}
