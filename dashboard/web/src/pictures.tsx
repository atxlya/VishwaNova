/** Pictures for the method page. They show ideas: no tool, rule or count in them is real. */
import type { ReactNode } from 'react'
import { type IconName, ICONS, LABELS } from './parts'

const Picture = ({ box = '0 22 520 276', children }: { box?: string; children: ReactNode }) => <svg className="pic" viewBox={box} aria-hidden="true">{children}</svg>
const Mark = ({ name, x, y, size = 24, colour }: { name: IconName; x: number; y: number; size?: number; colour?: string }) => (
  <g transform={`translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})`} style={{ color: colour }}><path className="p-icon" d={ICONS[name]} /></g>
)

/** A chain of calls that would do harm, with one link shut. */
export function ChainPicture() {
  const links: { x: number; y: number; icon: IconName; name: string }[] = [
    { x: 70, y: 250, icon: 'mail', name: 'A stranger writes' }, { x: 235, y: 120, icon: 'private', name: 'The agent looks' }, { x: 530, y: 150, icon: 'exit', name: 'It would leave' },
  ]
  return (
    <Picture box="0 0 600 340">
      <defs>
        <radialGradient id="glow-bad"><stop offset="0" stopColor="#ff5468" stopOpacity=".5" /><stop offset="1" stopColor="#ff5468" stopOpacity="0" /></radialGradient>
        <radialGradient id="glow-safe"><stop offset="0" stopColor="#5ad38d" stopOpacity=".5" /><stop offset="1" stopColor="#5ad38d" stopOpacity="0" /></radialGradient>
      </defs>
      {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M 0 ${40 + i * 65} C 180 ${20 + i * 60}, 380 ${90 + i * 45}, 600 ${20 + i * 75}`} fill="none" stroke="#5f78e8" strokeOpacity=".22" />)}
      <circle cx="70" cy="250" r="95" fill="url(#glow-bad)" /><circle cx="235" cy="120" r="95" fill="url(#glow-bad)" /><circle cx="395" cy="190" r="110" fill="url(#glow-safe)" />
      <path className="p-run" stroke="var(--danger)" strokeOpacity=".35" d="M 70 250 C 150 250, 150 120, 235 120 S 330 190, 370 190" />
      <path className="p-run p-flow" stroke="var(--danger)" d="M 70 250 C 150 250, 150 120, 235 120 S 330 190, 370 190" />
      <path d="M 420 190 C 470 190, 470 150, 530 150" fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="2" strokeDasharray="2 9" strokeLinecap="round" />
      {links.map((l, i) => (
        <g key={l.icon}>
          <circle cx={l.x} cy={l.y} r="34" fill={i === 2 ? '#1e1f24' : '#3b1222'} stroke={i === 2 ? '#ffffff40' : 'var(--danger)'} strokeWidth="1.5" />
          <Mark name={l.icon} x={l.x} y={l.y} size={28} colour={i === 2 ? 'var(--soft)' : 'var(--danger)'} />
          <text x={l.x} y={l.y + 62} textAnchor="middle" className={i === 2 ? 'p-soft' : undefined}>{l.name}</text>
        </g>
      ))}
      <g transform="translate(395 190)"><path d="M 0 -34 L 28 -23 V 0 C 28 19 16 30 0 37 C -16 30 -28 19 -28 0 V -23 Z" fill="var(--safe)" /><path d="M -11 1 L -3 10 L 12 -9" fill="none" stroke="#111215" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /></g>
      <text x="395" y="258" textAnchor="middle">One rule stops it</text>
    </Picture>
  )
}

export function LabelsPicture() {
  const rows: { icon: IconName; name: string; back: string; ink: string; width: number }[] = [
    { icon: 'source', name: LABELS.untrusted_source.name, back: 'var(--raised)', ink: 'var(--text)', width: 184 },
    { icon: 'private', name: LABELS.private_data.name, back: 'var(--private-back)', ink: 'var(--private-text)', width: 150 },
    { icon: 'exit', name: LABELS.sends_out.name, back: 'var(--out-back)', ink: 'var(--out-text)', width: 134 },
  ]
  return (
    <Picture>
      {rows.map((r, i) => {
        const y = 40 + i * 84
        return (
          <g key={r.icon}>
            <rect className="p-card" x="44" y={y} width="432" height="70" rx="16" />
            <rect className="p-bar" x="66" y={y + 23} width={[110, 86, 124][i]} height="9" rx="4.5" /><rect className="p-bar" x="66" y={y + 40} width={[76, 118, 64][i]} height="7" rx="3.5" opacity=".7" />
            <rect x={412 - r.width} y={y + 16} width={r.width} height="38" rx="19" fill={r.back} />
            <Mark name={r.icon} x={412 - r.width + 22} y={y + 35} size={19} colour={r.ink} />
            <text x={412 - r.width + 38} y={y + 41} style={{ fill: r.ink }}>{r.name}</text>
            <circle cx="444" cy={y + 35} r="14" fill="var(--safe-back)" /><Mark name="check" x={444} y={y + 35} size={17} colour="var(--safe)" />
          </g>
        )
      })}
    </Picture>
  )
}

export function PathsPicture() {
  const left = [100, 220], middle = [90, 230], right = [60, 160, 260]
  const dot = (x: number, y: number, icon: IconName, hit: boolean) => (
    <g key={`${x} ${y}`}><circle cx={x} cy={y} r="29" fill={hit ? 'var(--danger)' : 'var(--panel)'} /><Mark name={icon} x={x} y={y} size={24} colour={hit ? 'var(--panel)' : 'var(--soft)'} /></g>
  )
  const bend = (x: number, a: number, to: number, b: number) => `M ${x} ${a} C ${(x + to) / 2} ${a}, ${(x + to) / 2} ${b}, ${to} ${b}`
  const hot = `${bend(90, 100, 260, 230)} ${bend(260, 230, 430, 160)}`
  return (
    <Picture>
      {left.flatMap((a) => middle.map((b) => <path key={`${a} ${b}`} className="p-line" opacity=".55" d={bend(90, a, 260, b)} />))}
      {middle.flatMap((a) => right.map((b) => <path key={`${a} ${b}`} className="p-line" opacity=".55" d={bend(260, a, 430, b)} />))}
      <path className="p-run" stroke="var(--danger)" d={hot} />
      {left.map((y, i) => dot(90, y, 'source', i === 0))}
      {middle.map((y, i) => dot(260, y, 'private', i === 1))}
      {right.map((y, i) => dot(430, y, i === 2 ? 'destroy' : 'exit', i === 1))}
    </Picture>
  )
}

/** Sets of rules, shortest first: a longer bar costs more. */
export function RulesPicture() {
  const sets = [{ parts: [70, 46], word: 'Breaks a task', icon: 'cross' as const }, { parts: [84, 46, 58], word: 'Chosen', icon: 'check' as const }, { parts: [96, 70, 58, 50], word: 'Costs more', icon: null }]
  return (
    <Picture>
      {sets.map((s, i) => {
        const y = 48 + i * 82
        const picked = i === 1
        let x = 48
        return (
          <g key={s.word} opacity={picked ? 1 : 0.72}>
            {s.parts.map((w, k) => { const at = x; x += w + 6; return <rect key={k} x={at} y={y} width={w} height="58" rx="12" fill="#fff" fillOpacity={picked ? 1 : 0.24} /> })}
            {s.icon && <><circle cx={x + 24} cy={y + 29} r="15" fill="#fff" fillOpacity={picked ? 1 : 0.24} /><Mark name={s.icon} x={x + 24} y={y + 29} size={17} colour={picked ? '#2443e8' : '#fff'} /></>}
            <text x={s.icon ? x + 50 : x + 10} y={y + 35} style={{ fill: '#fff' }}>{s.word}</text>
          </g>
        )
      })}
    </Picture>
  )
}

export function CallsPicture() {
  const lanes = [{ y: 76, word: 'Allow', colour: '#93a8ff' }, { y: 160, word: 'Ask', colour: '#ffb84d' }, { y: 244, word: 'Block', colour: '#ff6f7d' }]
  return (
    <Picture>
      {lanes.map((l, i) => (
        <g key={l.word}>
          <path className="p-run" stroke={l.colour} strokeOpacity=".3" d={`M 40 ${l.y} H 232`} /><path className="p-run p-flow" stroke={l.colour} d={`M 40 ${l.y} H 232`} />
          {i === 0 && <path className="p-run" stroke={l.colour} d={`M 288 ${l.y} H 372`} />}
          {i === 1 && <path className="p-run" stroke={l.colour} strokeDasharray="2 9" d={`M 288 ${l.y} H 372`} />}
          <text x="396" y={l.y + 6} style={{ fill: i === 2 ? '#5ad38d' : l.colour }}>{l.word}</text>
        </g>
      ))}
      <rect x="232" y="28" width="56" height="264" rx="28" fill="#fff" fillOpacity=".1" stroke="#fff" strokeOpacity=".25" />
      <Mark name="check" x={260} y={76} size={26} colour="#93a8ff" /><Mark name="person" x={260} y={160} size={26} colour="#ffb84d" /><Mark name="shield" x={260} y={244} size={28} colour="#5ad38d" />
    </Picture>
  )
}

export function ReplayPicture() {
  const row = (y: number, word: string, draw: (x: number) => ReactNode) => <g><text x="44" y={y + 6}>{word}</text>{[0, 1, 2, 3, 4, 5].map((i) => <g key={i}>{draw(212 + i * 48)}</g>)}</g>
  return (
    <Picture>
      {row(80, 'Attacks, before', (x) => <><circle cx={x} cy="80" r="17" fill="var(--danger)" /><Mark name="exit" x={x} y={80} size={17} colour="var(--panel)" /></>)}
      {row(160, 'Attacks, after', (x) => <><circle cx={x} cy="160" r="16" fill="none" stroke="var(--safe)" strokeWidth="2" /><Mark name="shield" x={x} y={160} size={16} colour="var(--safe)" /></>)}
      {row(240, 'Normal tasks', (x) => <><circle cx={x} cy="240" r="17" fill="var(--safe)" /><Mark name="check" x={x} y={240} size={17} colour="var(--panel)" /></>)}
    </Picture>
  )
}
