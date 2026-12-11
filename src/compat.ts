// 客户端浏览器版本和访问协议不可控（旧内核、HTTP 内网地址）。缺失的 API 在入口处统一补齐，
// 业务代码不必逐处判断。必须在其他模块之前导入，否则模块加载期的调用会先失败。
if(typeof globalThis.structuredClone!=='function'){
  // 仅用于克隆接口返回的 JSON 配置，不涉及 Date/Map 等需要结构化克隆的类型。
  globalThis.structuredClone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
}

if(!Array.prototype.at){
  Object.defineProperty(Array.prototype,'at',{
    configurable:true,writable:true,
    value(this:unknown[],index:number){const i=Math.trunc(index)||0,k=i<0?this.length+i:i;return k<0||k>=this.length?undefined:this[k]}
  })
}
