export type AdminRelease = {schema:1;version:string;builtAt:string}
declare const __YHT_ADMIN_RELEASE__: AdminRelease
export const currentAdminRelease = __YHT_ADMIN_RELEASE__

export function readAdminRelease(value:unknown):AdminRelease|null {
  if(!value||typeof value!=='object')return null
  const candidate=value as Partial<AdminRelease>
  if(candidate.schema!==1||typeof candidate.version!=='string'||
    !/^[a-zA-Z0-9._-]{1,96}$/.test(candidate.version)||
    typeof candidate.builtAt!=='string'||!Number.isFinite(Date.parse(candidate.builtAt)))return null
  return candidate as AdminRelease
}

export function releaseRefreshUrl(version:string|undefined,href=window.location.href):string {
  const url=new URL(href)
  // Change only this parameter. Keep deep links, other parameters and the hash.
  url.searchParams.set('__yht_release',version||String(Date.now()))
  return url.href
}

export async function fetchAdminRelease(signal:AbortSignal):Promise<AdminRelease|null> {
  const url=new URL(`${import.meta.env.BASE_URL}admin-version.json`,window.location.origin)
  url.searchParams.set('_check',String(Date.now()))
  const response=await fetch(url,{signal,cache:'no-store',credentials:'omit',redirect:'error',
    headers:{Accept:'application/json','Cache-Control':'no-cache'}})
  // An old deployment may fall back to index.html, or a proxy may be unavailable.
  // Neither means a new release exists; never reload on these failures.
  if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('application/json'))return null
  return readAdminRelease(await response.json())
}
