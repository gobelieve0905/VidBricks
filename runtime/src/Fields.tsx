type Value = string|number|boolean;
type Field = {key:string, label:string, control:string, value:Value, range?:[number,number],
  options?:Value[],slot:'props'|'content'};
type Change = {op:'layer',id:string,value:{props:Record<string,Value>}} |
  {op:string,id:string,value:Value};

// The host owns draft state. Controls and AI proposals use the same operation format.
export function Fields({id,controls,change}:{id:string,controls:Field[],change:(op:Change)=>void}) {
  return controls.map(({key,label,control,value,options,range,slot})=>{
    const update = (next:Value) => change(slot==='props'
      ? {op:'layer',id,value:{props:{[key]:next}}} : {op:key,id,value:next});
    return <label key={key}>{label}
      {options ? <select value={options.indexOf(value)} onChange={e=>update(options[e.target.selectedIndex])}>
        {options.map((v,i)=><option key={i} value={i}>{String(v)}</option>)}
      </select> : control==='checkbox'
        ? <input type="checkbox" checked={Boolean(value)} onChange={e=>update(e.target.checked)}/>
        : <input type={control} value={String(value)} min={range?.[0]} max={range?.[1]}
            step={control==='number'?'any':undefined}
            onChange={e=>update(control==='number'?e.target.valueAsNumber:e.target.value)}/>}
    </label>;
  });
}
