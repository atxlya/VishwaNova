/** What every page outside the control room shares: the bar on top, the foot, and how a page starts. */
import '@fontsource-variable/archivo/standard.css'
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import './tokens.css'
import './styles.css'
import './site.css'
import { type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeButton } from './theme'

const PAGES = [
  { href: '/how/', name: 'How it works' }, { href: '/evidence/', name: 'Evidence' }, { href: '/app/?import', name: 'Import an agent' },
]
const Links = ({ here }: { here?: string }) => PAGES.map((p) => (
  <a key={p.href} href={p.href} aria-current={p.href === here ? 'page' : undefined}>{p.name}</a>
))

export function Page({ here, children }: { here?: string; children: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <a className="top-name" href="/" translate="no" aria-current={here === '/' ? 'page' : undefined}>ChainSentry</a>
        <nav className="top-links" aria-label="Main"><Links here={here} /></nav>
        <div className="top-do">
          <ThemeButton />
          <a className="button cta top-cta" href="/app/">Open control room</a>
          <button className="quiet top-more" popoverTarget="menu">Menu</button>
        </div>
        <nav className="menu" id="menu" popover="auto" aria-label="Menu"><Links here={here} /><a href="/app/">Control room</a></nav>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="foot">
        <p><b translate="no">ChainSentry</b> runs on this computer. The example agent and all of its tools are simulated.</p>
        <nav aria-label="Footer"><Links here={here} /><a href="/how/#limits">Known limits</a><a href="/app/">Control room</a></nav>
      </footer>
    </>
  )
}

export const show = (page: ReactNode) => createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
