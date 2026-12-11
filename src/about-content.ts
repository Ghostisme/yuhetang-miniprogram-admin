import type { Site } from './types'

/** Missing = legacy cover. Explicit empty string = no cover, never re-use another module. */
export function aboutImage(site: Pick<Site, 'about' | 'hero'>): string {
  return (site.about ? site.about.image : site.hero.image).trim()
}

/** Freeze legacy fallback on load so changing the home cover cannot change About. */
export function withAboutContent(site: Site): Site {
  return { ...site, about: { image: aboutImage(site) } }
}

export function aboutImageDuplicates(site: Site): string[] {
  const image = aboutImage(site)
  if (!image) return []
  return [
    ...(image === site.hero.image.trim() ? ['首页封面'] : []),
    ...(site.galleryGroups.some(group => group.images.some(path => path.trim() === image)) ? ['空间美学相册'] : []),
  ]
}
