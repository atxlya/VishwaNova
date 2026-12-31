/** Light or dark. Light until the visitor chooses, and then their choice, on every page. */
import { flushSync } from 'react-dom'
import { useSyncExternalStore } from 'react'

const root = document.documentElement
const isDark = () => root.dataset.theme === 'dark'
const listeners = new Set<() => void>()

function set(dark: boolean) {
  if (dark) root.dataset.theme = 'dark'
  else delete root.dataset.theme
  document.querySelector<HTMLMetaElement>('[name=theme-color]')!.content = getComputedStyle(root).getPropertyValue('--block-ink').trim()
  listeners.forEach((l) => l())
}
// The same choice in every open tab
addEventListener('storage', (e) => { if (e.key === 'theme') set(e.newValue === 'dark') })

export const watchTheme = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function ThemeButton() {
  const dark = useSyncExternalStore(watchTheme, isDark)
  const change = () => {
    const next = !isDark()
    try { localStorage.setItem('theme', next ? 'dark' : 'light') } catch { /* private window: it lasts as long as the page */ }
    // A soft change of light, never a flash
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return set(next)
    document.startViewTransition(() => flushSync(() => set(next)))
  }
  const name = dark ? 'Use light mode' : 'Use dark mode'
  return (
    <button className="quiet icon" aria-label={name} title={name} onClick={change}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {dark ? <><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>
          : <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4 8.2 8.2 0 1 0 20 14.2Z" />}
      </svg>
    </button>
  )
}
